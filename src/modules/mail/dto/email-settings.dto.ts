import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';
import type { EffectiveEmailSettings } from '../email-settings.service';

/** Non-blank: whitespace-only strings are a 400, not an empty value (repo DTO rule). */
const NON_BLANK = /\S/;

export class UpdateEmailSettingsDto {
  @ApiPropertyOptional({ description: 'Whether notification email (incl. disconnect alerts) is sent', default: false })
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

  @ApiPropertyOptional({ description: 'SMTP port', default: 587, minimum: 1, maximum: 65535 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @ApiPropertyOptional({ description: 'Implicit TLS (usually port 465); false negotiates STARTTLS', default: false })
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
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(1440)
  alertCooldownMinutes?: number;
}

export class EmailSettingsResponseDto {
  @ApiProperty({ description: 'Effective enabled flag (EMAIL_ENABLED env wins over the stored value)' })
  enabled!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  host!: string | null;

  @ApiProperty()
  port!: number;

  @ApiProperty()
  secure!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  username!: string | null;

  @ApiProperty({ description: 'Whether an SMTP password is in effect (the password itself is never returned)' })
  passwordSet!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Last 4 characters of the effective password' })
  passwordLast4!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  fromName!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  fromAddress!: string | null;

  @ApiProperty()
  alertCooldownMinutes!: number;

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
  @ApiProperty({ description: 'True when the SMTP server accepted the test email' })
  ok!: boolean;

  @ApiProperty({ description: 'Human-readable outcome (never contains the SMTP password)' })
  message!: string;
}
