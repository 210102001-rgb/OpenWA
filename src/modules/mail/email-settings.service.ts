import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { EMAIL_DEFAULT_ALERT_COOLDOWN_MINUTES, EmailSettings } from './entities/email-settings.entity';
import { UpdateEmailSettingsDto } from './dto/email-settings.dto';

/** The settings row's fixed primary key. */
export const EMAIL_SETTINGS_ID = 1;

/**
 * SMTP settings as actually used for sending: the stored row merged with environment
 * overrides. `password` is the effective secret — internal only, never serialized.
 */
export interface EffectiveEmailSettings {
  enabled: boolean;
  host: string | null;
  port: number;
  secure: boolean;
  username: string | null;
  password: string | null;
  fromName: string | null;
  fromAddress: string | null;
  alertCooldownMinutes: number;
  /** Optional HTTPS hosted-logo URL for rendered email; null = dashboard logo, then CID. */
  logoUrl: string | null;
  /** Send failure-rate alert: toggle, threshold %, window minutes, min attempts, cooldown minutes. */
  failureAlertEnabled: boolean;
  failureAlertThresholdPercent: number;
  failureAlertWindowMinutes: number;
  failureAlertMinAttempts: number;
  failureAlertCooldownMinutes: number;
  /** API field names an env var currently overrides (see envOverrides marking on GET). */
  envOverrides: string[];
}

/** Env var → API field name. A non-blank, parseable env value wins over the stored row. */
const ENV_FIELDS = {
  enabled: 'EMAIL_ENABLED',
  host: 'SMTP_HOST',
  port: 'SMTP_PORT',
  secure: 'SMTP_SECURE',
  username: 'SMTP_USER',
  password: 'SMTP_PASS',
  fromName: 'SMTP_FROM_NAME',
  fromAddress: 'SMTP_FROM_ADDRESS',
  logoUrl: 'EMAIL_LOGO_URL',
} as const;

function envString(key: string): string | undefined {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === '') return undefined;
  return raw.trim();
}

function envBoolean(key: string): boolean | undefined {
  const raw = envString(key)?.toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return undefined;
}

function envPort(key: string): number | undefined {
  const raw = envString(key);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : undefined;
}

/**
 * Deployment-wide SMTP settings (sys_pref): one stored row, partial upserts, and the
 * env-override merge. Precedence mirrors the repo rule (process env > .env > dashboard):
 * any SMTP_* / EMAIL_ENABLED value present in the environment beats the stored field,
 * and GET marks those fields in `envOverrides` so the dashboard can show why an edit
 * does not take effect. Blank or unparseable env values count as unset.
 */
@Injectable()
export class EmailSettingsService {
  private readonly logger = createLogger('EmailSettingsService');

  constructor(
    @InjectRepository(EmailSettings, 'main')
    private readonly settingsRepository: Repository<EmailSettings>,
  ) {}

  /** The stored row, or null before the first save. */
  async getStored(): Promise<EmailSettings | null> {
    return this.settingsRepository.findOne({ where: { id: EMAIL_SETTINGS_ID } });
  }

  /** Stored settings with env overrides applied — the only view sending code may use. */
  async getEffective(): Promise<EffectiveEmailSettings> {
    return this.mergeWith(await this.getStored());
  }

  /**
   * Partial upsert of the stored row. The password is write-only: omitted keeps the
   * stored value, null clears it, a string replaces it (blank strings never reach here —
   * the DTO rejects them with 400). Env-overridden fields are still stored; they simply
   * stay shadowed until the env var is removed.
   */
  async upsert(dto: UpdateEmailSettingsDto): Promise<EffectiveEmailSettings> {
    const settings =
      (await this.getStored()) ??
      this.settingsRepository.create({
        id: EMAIL_SETTINGS_ID,
        enabled: false,
        host: null,
        port: 587,
        secure: false,
        username: null,
        password: null,
        fromName: null,
        fromAddress: null,
        alertCooldownMinutes: EMAIL_DEFAULT_ALERT_COOLDOWN_MINUTES,
        logoUrl: null,
        failureAlertEnabled: false,
        failureAlertThresholdPercent: 20,
        failureAlertWindowMinutes: 60,
        failureAlertMinAttempts: 10,
        failureAlertCooldownMinutes: 60,
      });

    if (dto.enabled !== undefined) settings.enabled = dto.enabled;
    if (dto.host !== undefined) settings.host = dto.host === null ? null : dto.host.trim();
    if (dto.port !== undefined) settings.port = dto.port;
    if (dto.secure !== undefined) settings.secure = dto.secure;
    if (dto.username !== undefined) settings.username = dto.username === null ? null : dto.username.trim();
    if (dto.password !== undefined) settings.password = dto.password;
    if (dto.fromName !== undefined) settings.fromName = dto.fromName === null ? null : dto.fromName.trim();
    if (dto.fromAddress !== undefined) {
      settings.fromAddress = dto.fromAddress === null ? null : dto.fromAddress.trim();
    }
    if (dto.alertCooldownMinutes !== undefined) settings.alertCooldownMinutes = dto.alertCooldownMinutes;
    if (dto.logoUrl !== undefined) settings.logoUrl = dto.logoUrl === null ? null : dto.logoUrl.trim();
    if (dto.failureAlertEnabled !== undefined) settings.failureAlertEnabled = dto.failureAlertEnabled;
    if (dto.failureAlertThresholdPercent !== undefined) {
      settings.failureAlertThresholdPercent = dto.failureAlertThresholdPercent;
    }
    if (dto.failureAlertWindowMinutes !== undefined) settings.failureAlertWindowMinutes = dto.failureAlertWindowMinutes;
    if (dto.failureAlertMinAttempts !== undefined) settings.failureAlertMinAttempts = dto.failureAlertMinAttempts;
    if (dto.failureAlertCooldownMinutes !== undefined) {
      settings.failureAlertCooldownMinutes = dto.failureAlertCooldownMinutes;
    }

    // Validate the EFFECTIVE result: enabling with no host anywhere (stored or env)
    // would arm alerts that can only fail, so refuse the save instead.
    const effective = this.mergeWith(settings);
    if (effective.enabled && !effective.host) {
      throw new BadRequestException('host is required when email is enabled');
    }

    await this.settingsRepository.save(settings);
    this.logger.log('Email settings saved', { enabled: effective.enabled, host: effective.host });
    return effective;
  }

  /** Merge a stored (or not-yet-saved) row with env overrides; null means never saved. */
  private mergeWith(settings: EmailSettings | null): EffectiveEmailSettings {
    const effective: EffectiveEmailSettings = {
      enabled: settings?.enabled ?? false,
      host: settings?.host ?? null,
      port: settings?.port ?? 587,
      secure: settings?.secure ?? false,
      username: settings?.username ?? null,
      password: settings?.password ?? null,
      fromName: settings?.fromName ?? null,
      fromAddress: settings?.fromAddress ?? null,
      alertCooldownMinutes: settings?.alertCooldownMinutes ?? EMAIL_DEFAULT_ALERT_COOLDOWN_MINUTES,
      logoUrl: settings?.logoUrl ?? null,
      failureAlertEnabled: settings?.failureAlertEnabled ?? false,
      failureAlertThresholdPercent: settings?.failureAlertThresholdPercent ?? 20,
      failureAlertWindowMinutes: settings?.failureAlertWindowMinutes ?? 60,
      failureAlertMinAttempts: settings?.failureAlertMinAttempts ?? 10,
      failureAlertCooldownMinutes: settings?.failureAlertCooldownMinutes ?? 60,
      envOverrides: [],
    };
    const override = <K extends keyof typeof ENV_FIELDS>(field: K, value: EffectiveEmailSettings[K] | undefined) => {
      if (value !== undefined) {
        effective[field] = value;
        effective.envOverrides.push(field);
      }
    };
    override('enabled', envBoolean(ENV_FIELDS.enabled));
    override('host', envString(ENV_FIELDS.host));
    override('port', envPort(ENV_FIELDS.port));
    override('secure', envBoolean(ENV_FIELDS.secure));
    override('username', envString(ENV_FIELDS.username));
    override('password', envString(ENV_FIELDS.password));
    override('fromName', envString(ENV_FIELDS.fromName));
    override('fromAddress', envString(ENV_FIELDS.fromAddress));
    override('logoUrl', envString(ENV_FIELDS.logoUrl));
    return effective;
  }
}
