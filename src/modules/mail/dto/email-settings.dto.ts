import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsInt, IsOptional, IsString, IsUrl, Matches, Max, MaxLength, Min } from 'class-validator';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';
import type { EffectiveEmailSettings } from '../email-settings.service';

/** Non-blank: whitespace-only strings are a 400, not an empty value (repo DTO rule). */
const NON_BLANK = /\S/;

export class UpdateEmailSettingsDto {
  @ApiPropertyOptional({
    description: 'Whether notification email (incl. disconnect alerts) is sent',
    default: false,
    example: true,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: 'SMTP host. Required (stored or via SMTP_HOST) while enabled. Send null to clear.',
    example: 'smtp.example.com',
    nullable: true,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(255)
  host?: string | null;

  @ApiPropertyOptional({ description: 'SMTP port', default: 587, minimum: 1, maximum: 65535, example: 587 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @ApiPropertyOptional({
    description: 'Implicit TLS (usually port 465); false negotiates STARTTLS',
    default: false,
    example: false,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  secure?: boolean;

  @ApiPropertyOptional({
    description: 'SMTP username. Send null to clear.',
    example: 'alerts@example.com',
    nullable: true,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(255)
  username?: string | null;

  @ApiPropertyOptional({
    description: 'SMTP password (write-only: stored, never returned). Omit to keep, send null to clear.',
    writeOnly: true,
    nullable: true,
    maxLength: 512,
    example: 'smtp-password',
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(512)
  password?: string | null;

  @ApiPropertyOptional({
    description: 'Display name on outgoing mail. Send null to clear.',
    example: 'OpenWA',
    nullable: true,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(255)
  fromName?: string | null;

  @ApiPropertyOptional({
    description: 'Sender address. Falls back to username when unset. Send null to clear.',
    example: 'alerts@example.com',
    nullable: true,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @IsEmail()
  @MaxLength(255)
  fromAddress?: string | null;

  @ApiPropertyOptional({
    description: 'Minimum minutes between two disconnect alerts for the same session (0 = no cooldown)',
    default: 15,
    minimum: 0,
    maximum: 1440,
    example: 15,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(1440)
  alertCooldownMinutes?: number;

  @ApiPropertyOptional({
    description:
      'Public HTTPS URL of the brand logo shown in rendered email. When set, emails reference this ' +
      'URL and attach nothing (some mail clients list inline CID images as attachments). When unset, ' +
      'the logo falls back to the public dashboard URL, then to an inline CID image. Send null to clear.',
    example: 'https://example.com/goffi-beacon-logo.png',
    nullable: true,
    maxLength: 1024,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1024)
  logoUrl?: string | null;

  @ApiPropertyOptional({
    description: 'Whether the send failure-rate alert email is armed (evaluated per session)',
    default: false,
    example: true,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  failureAlertEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Failure percentage (failed / attempts) at or above which a session alerts',
    default: 20,
    minimum: 1,
    maximum: 100,
    example: 20,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(100)
  failureAlertThresholdPercent?: number;

  @ApiPropertyOptional({
    description: 'Trailing evaluation window in minutes for the failure rate',
    default: 60,
    minimum: 5,
    maximum: 1440,
    example: 60,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(5)
  @Max(1440)
  failureAlertWindowMinutes?: number;

  @ApiPropertyOptional({
    description: 'Minimum send attempts in the window before a session can alert (a single failure never alerts)',
    default: 10,
    minimum: 1,
    maximum: 10000,
    example: 10,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(10000)
  failureAlertMinAttempts?: number;

  @ApiPropertyOptional({
    description: 'Minimum minutes between two failure-rate alerts for the same session (0 = no cooldown)',
    default: 60,
    minimum: 0,
    maximum: 1440,
    example: 60,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(1440)
  failureAlertCooldownMinutes?: number;
}

export class EmailSettingsResponseDto {
  @ApiProperty({
    description: 'Effective enabled flag (EMAIL_ENABLED env wins over the stored value)',
    example: true,
  })
  enabled!: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Effective SMTP host (SMTP_HOST env wins over the stored value); null when unset',
    example: 'smtp.example.com',
  })
  host!: string | null;

  @ApiProperty({ description: 'Effective SMTP port', example: 587 })
  port!: number;

  @ApiProperty({ description: 'Effective implicit-TLS flag (true = implicit TLS, false = STARTTLS)', example: false })
  secure!: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Effective SMTP username; null when unset',
    example: 'alerts@example.com',
  })
  username!: string | null;

  @ApiProperty({
    description: 'Whether an SMTP password is in effect (the password itself is never returned)',
    example: true,
  })
  passwordSet!: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Last 4 characters of the effective password; null when no password is set',
    example: 'w0rd',
  })
  passwordLast4!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Effective display name on outgoing mail; null when unset',
    example: 'OpenWA',
  })
  fromName!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Effective sender address; falls back to the username at send time when null',
    example: 'alerts@example.com',
  })
  fromAddress!: string | null;

  @ApiProperty({
    description: 'Minimum minutes between two disconnect alerts for the same session (0 = no cooldown)',
    example: 15,
  })
  alertCooldownMinutes!: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Effective hosted-logo HTTPS URL for rendered email (EMAIL_LOGO_URL env wins over the stored value); ' +
      'null means the logo falls back to the public dashboard URL, then to an inline CID image',
    example: 'https://example.com/goffi-beacon-logo.png',
  })
  logoUrl!: string | null;

  @ApiProperty({ description: 'Whether the send failure-rate alert email is armed', example: false })
  failureAlertEnabled!: boolean;

  @ApiProperty({ description: 'Failure percentage at or above which a session alerts', example: 20 })
  failureAlertThresholdPercent!: number;

  @ApiProperty({ description: 'Trailing evaluation window in minutes for the failure rate', example: 60 })
  failureAlertWindowMinutes!: number;

  @ApiProperty({ description: 'Minimum send attempts in the window before a session can alert', example: 10 })
  failureAlertMinAttempts!: number;

  @ApiProperty({
    description: 'Minimum minutes between two failure-rate alerts for the same session (0 = no cooldown)',
    example: 60,
  })
  failureAlertCooldownMinutes!: number;

  @ApiProperty({
    type: [String],
    description:
      'Field names currently overridden by environment variables (SMTP_* / EMAIL_ENABLED); ' +
      'stored values for these fields are kept but do not take effect until the env var is removed',
    example: ['host', 'password'],
  })
  envOverrides!: string[];

  static fromEffective(effective: EffectiveEmailSettings): EmailSettingsResponseDto {
    return {
      enabled: effective.enabled,
      host: effective.host,
      port: effective.port,
      secure: effective.secure,
      username: effective.username,
      passwordSet: Boolean(effective.password),
      passwordLast4: effective.password ? effective.password.slice(-4) : null,
      fromName: effective.fromName,
      fromAddress: effective.fromAddress,
      alertCooldownMinutes: effective.alertCooldownMinutes,
      logoUrl: effective.logoUrl,
      failureAlertEnabled: effective.failureAlertEnabled,
      failureAlertThresholdPercent: effective.failureAlertThresholdPercent,
      failureAlertWindowMinutes: effective.failureAlertWindowMinutes,
      failureAlertMinAttempts: effective.failureAlertMinAttempts,
      failureAlertCooldownMinutes: effective.failureAlertCooldownMinutes,
      envOverrides: effective.envOverrides,
    };
  }
}

export class TestEmailDto {
  @ApiProperty({ description: 'Recipient of the test email', example: 'admin@example.com', maxLength: 255 })
  @IsString()
  @Matches(NON_BLANK)
  @IsEmail()
  @MaxLength(255)
  to!: string;
}

export class TestEmailResponseDto {
  @ApiProperty({ description: 'True when the SMTP server accepted the test email', example: true })
  ok!: boolean;

  @ApiProperty({
    description: 'Human-readable outcome (never contains the SMTP password)',
    example: 'Email sent to admin@example.com',
  })
  message!: string;
}
