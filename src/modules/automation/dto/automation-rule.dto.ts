import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';
import { MESSAGE_TEXT_MAX_LENGTH } from '../../message/dto/send-message.dto';
import { WebhookFilters } from '../../webhook/filters/filter-types';
import { IsValidWebhookFilters } from '../../webhook/filters/filter-validation';
import { AutomationRule } from '../entities/automation-rule.entity';

/** Longest quiet period a rule may ask for: one day. */
export const AUTOMATION_COOLDOWN_MAX_SECONDS = 86_400;

const CONDITIONS_DESCRIPTION =
  'Match conditions in the webhook filter format (message family: sender, recipient, body, type, ' +
  'isGroup, fromMe, hasMedia, mentions). All conditions must match (AND). Omitted or empty means ' +
  'the rule matches every inbound message.';

const COOLDOWN_DESCRIPTION =
  'Quiet period per chat, in seconds: after the rule replies in a chat it stays silent there for ' +
  'this long (default 60, 0 disables). This is the guard against two auto-repliers answering each ' +
  'other forever, so disable it knowingly.';

const CHAINING_DESCRIPTION =
  'Fonnte-style chaining menu: after this rule replies, the sender’s next message is read as a menu ' +
  'pick (number, label, ya/tidak, or menu/home/awal/0 to return to the start). The reply text may ' +
  'embed {choices}, {yn} and {home}; missing tokens are appended. {name}/{sender} are substituted.';

export class ChainingChoiceDto {
  @ApiProperty({ description: 'Menu label shown in the numbered list', example: 'Info harga', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label!: string;

  @ApiPropertyOptional({
    description: 'Terminal reply sent when this choice is picked (ends the menu)',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText?: string;

  @ApiPropertyOptional({
    description: 'Jump to this rule’s reply instead; the menu continues when that rule chains too',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  targetRuleId?: string;
}

export class ChainingYnSideDto {
  @ApiPropertyOptional({
    description: 'Terminal reply for this yes/no side (ends the menu)',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText?: string;

  @ApiPropertyOptional({ description: 'Jump to this rule’s reply for this yes/no side' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  targetRuleId?: string;
}

export class ChainingYnDto {
  @ApiPropertyOptional({ description: 'What a “ya” answer does', type: ChainingYnSideDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingYnSideDto)
  yes?: ChainingYnSideDto;

  @ApiPropertyOptional({ description: 'What a “tidak” answer does', type: ChainingYnSideDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingYnSideDto)
  no?: ChainingYnSideDto;
}

export class ChainingConfigDto {
  @ApiPropertyOptional({
    description: 'Numbered menu choices (1–12); each needs replyText and/or targetRuleId',
    type: [ChainingChoiceDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => ChainingChoiceDto)
  choices?: ChainingChoiceDto[];

  @ApiPropertyOptional({ description: 'Yes/no prompt; at least one side must be configured', type: ChainingYnDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingYnDto)
  yn?: ChainingYnDto;
}

export class CreateAutomationRuleDto {
  @ApiProperty({ description: 'Display name for the rule', example: 'Greet new enquiries', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    description: 'Text sent back into the chat when the rule matches',
    example: 'Thanks for reaching out — we reply within the hour.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText!: string;

  @ApiPropertyOptional({ description: CONDITIONS_DESCRIPTION })
  @IsOptional()
  @IsValidWebhookFilters()
  conditions?: WebhookFilters | null;

  @ApiPropertyOptional({
    description: COOLDOWN_DESCRIPTION,
    default: 60,
    minimum: 0,
    maximum: AUTOMATION_COOLDOWN_MAX_SECONDS,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(AUTOMATION_COOLDOWN_MAX_SECONDS)
  cooldownSeconds?: number;

  @ApiPropertyOptional({ description: 'Whether the rule is active', default: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: CHAINING_DESCRIPTION, type: ChainingConfigDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingConfigDto)
  chaining?: ChainingConfigDto | null;
}

export class UpdateAutomationRuleDto {
  @ApiPropertyOptional({ description: 'Display name for the rule', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Text sent back into the chat when the rule matches',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText?: string;

  @ApiPropertyOptional({ description: CONDITIONS_DESCRIPTION })
  @IsOptional()
  @IsValidWebhookFilters()
  conditions?: WebhookFilters | null;

  @ApiPropertyOptional({ description: COOLDOWN_DESCRIPTION, minimum: 0, maximum: AUTOMATION_COOLDOWN_MAX_SECONDS })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(AUTOMATION_COOLDOWN_MAX_SECONDS)
  cooldownSeconds?: number;

  @ApiPropertyOptional({ description: 'Whether the rule is active' })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: CHAINING_DESCRIPTION + ' Send null to remove the menu.',
    type: ChainingConfigDto,
    nullable: true,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingConfigDto)
  chaining?: ChainingConfigDto | null;
}

export class AutomationRuleResponseDto {
  @ApiProperty()
  @Expose()
  id!: string;

  @ApiProperty()
  @Expose()
  sessionId!: string;

  @ApiProperty()
  @Expose()
  name!: string;

  @ApiProperty()
  @Expose()
  enabled!: boolean;

  @ApiPropertyOptional({ description: CONDITIONS_DESCRIPTION, nullable: true })
  @Expose()
  conditions!: WebhookFilters | null;

  @ApiProperty()
  @Expose()
  replyText!: string;

  @ApiPropertyOptional({ description: CHAINING_DESCRIPTION, type: ChainingConfigDto, nullable: true })
  @Expose()
  chaining!: ChainingConfigDto | null;

  @ApiProperty()
  @Expose()
  cooldownSeconds!: number;

  @ApiProperty()
  @Expose()
  createdAt!: Date;

  @ApiProperty()
  @Expose()
  updatedAt!: Date;

  static fromEntity(rule: AutomationRule): AutomationRuleResponseDto {
    return plainToInstance(AutomationRuleResponseDto, rule, { excludeExtraneousValues: true });
  }
}
