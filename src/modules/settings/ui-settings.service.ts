import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { UiSettings } from './entities/ui-settings.entity';
import { UpdateUiSettingsDto } from './dto/ui-settings.dto';

/** The settings row's fixed primary key. */
export const UI_SETTINGS_ID = 1;

/**
 * Every dashboard sidebar nav key, in sidebar order (mirrors `allNavItems` in
 * dashboard/src/components/Layout.tsx). `dashboard` is core: the dashboard always
 * renders it, so it is accepted here but never needs to be listed to stay visible.
 */
export const UI_MODULE_KEYS = [
  'dashboard',
  'onboarding',
  'sessions',
  'webhooks',
  'templates',
  'users',
  'send',
  'phonebook',
  'autoreply',
  'submission',
  'followUp',
  'rotator',
  'flow',
  'ai',
  'messageHistory',
  'invoices',
  'packages',
  'infrastructure',
  'emailSettings',
  'plugins',
  'logs',
] as const;

const KNOWN_KEYS = new Set<string>(UI_MODULE_KEYS);

/** Effective module visibility: stored list merged with the env override. */
export interface EffectiveUiSettings {
  /** Enabled nav keys; null = every module enabled. */
  enabledModules: string[] | null;
  /** True when UI_ENABLED_MODULES shadows the stored list. */
  envOverride: boolean;
}

/**
 * Parse UI_ENABLED_MODULES (comma-separated nav keys). Blank counts as unset;
 * unknown keys are dropped, and a value with no known key at all counts as
 * unparseable (unset) rather than hiding every menu by typo.
 */
function envEnabledModules(): string[] | undefined {
  const raw = process.env.UI_ENABLED_MODULES;
  if (raw === undefined || raw.trim() === '') return undefined;
  const keys = [
    ...new Set(
      raw
        .split(',')
        .map(key => key.trim())
        .filter(key => KNOWN_KEYS.has(key)),
    ),
  ];
  return keys.length > 0 ? keys : undefined;
}

/**
 * Dashboard module-visibility settings: one stored row, and the env-override merge.
 * Precedence mirrors the email settings (process env > .env > dashboard): a
 * non-blank UI_ENABLED_MODULES wins over the stored list, and GET reports
 * `envOverride: true` so the dashboard can show why an edit does not take effect.
 * A null list means every module is enabled — the default before the first save,
 * so existing installs keep their full menu until an admin restricts it.
 */
@Injectable()
export class UiSettingsService {
  private readonly logger = createLogger('UiSettingsService');

  constructor(
    @InjectRepository(UiSettings, 'main')
    private readonly settingsRepository: Repository<UiSettings>,
  ) {}

  /** The stored row, or null before the first save. */
  async getStored(): Promise<UiSettings | null> {
    return this.settingsRepository.findOne({ where: { id: UI_SETTINGS_ID } });
  }

  /** Stored visibility with the env override applied — the only view clients may use. */
  async getEffective(): Promise<EffectiveUiSettings> {
    return this.mergeWith(await this.getStored());
  }

  /**
   * Upsert the stored list. `enabledModules` omitted keeps the stored value,
   * null clears the restriction (all modules enabled), an array replaces it.
   * Unknown keys are refused with 400 — a typo must never silently hide or
   * fail to hide a menu. The `dashboard` key is stored as given; the dashboard
   * treats it as always-on regardless of the list.
   */
  async upsert(dto: UpdateUiSettingsDto): Promise<EffectiveUiSettings> {
    if (dto.enabledModules !== undefined && dto.enabledModules !== null) {
      const unknown = [...new Set(dto.enabledModules.filter(key => !KNOWN_KEYS.has(key)))];
      if (unknown.length > 0) {
        throw new BadRequestException(`unknown module keys: ${unknown.join(', ')}`);
      }
    }

    const settings =
      (await this.getStored()) ??
      this.settingsRepository.create({
        id: UI_SETTINGS_ID,
        enabledModules: null,
      });

    if (dto.enabledModules !== undefined) {
      settings.enabledModules = dto.enabledModules === null ? null : [...new Set(dto.enabledModules)];
    }

    await this.settingsRepository.save(settings);
    const effective = this.mergeWith(settings);
    this.logger.log('UI settings saved', {
      enabledModules: effective.enabledModules,
      envOverride: effective.envOverride,
    });
    return effective;
  }

  /** Merge a stored (or not-yet-saved) row with the env override; null means never saved. */
  private mergeWith(settings: UiSettings | null): EffectiveUiSettings {
    const env = envEnabledModules();
    if (env !== undefined) {
      return { enabledModules: env, envOverride: true };
    }
    return { enabledModules: settings?.enabledModules ?? null, envOverride: false };
  }
}
