import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { UI_MODULE_KEYS, type EffectiveUiSettings } from '../ui-settings.service';

export class UpdateUiSettingsDto {
  @ApiPropertyOptional({
    type: [String],
    nullable: true,
    description:
      'Dashboard nav keys to show (e.g. ["sessions", "send", "emailSettings"]). Send null to ' +
      'show every module again; omit to keep the stored list. Unknown keys are rejected with 400. ' +
      'The dashboard home (`dashboard`) is core and always shown regardless of this list.',
    example: ['sessions', 'send', 'emailSettings'],
    enum: [...UI_MODULE_KEYS],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  enabledModules?: string[] | null;
}

export class UiSettingsResponseDto {
  @ApiProperty({
    type: [String],
    nullable: true,
    description:
      'Effective enabled nav keys (UI_ENABLED_MODULES env wins over the stored list); ' +
      'null means every module is enabled',
    example: ['sessions', 'send', 'emailSettings'],
  })
  enabledModules!: string[] | null;

  @ApiProperty({
    description:
      'True when the UI_ENABLED_MODULES environment variable currently shadows the stored list; ' +
      'stored edits stay saved but do not take effect until the variable is removed',
    example: false,
  })
  envOverride!: boolean;

  static fromEffective(effective: EffectiveUiSettings): UiSettingsResponseDto {
    return {
      enabledModules: effective.enabledModules,
      envOverride: effective.envOverride,
    };
  }
}
