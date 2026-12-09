import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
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
import type { AutomationResponseType } from '../entities/automation-rule.entity';

/** Longest quiet period a rule may ask for: one day. */
export const AUTOMATION_COOLDOWN_MAX_SECONDS = 86_400;

/** Poll bounds, mirroring the poll-template DTO (WhatsApp polls hold 2–12 choices). */
export const AUTOMATION_POLL_MIN_OPTIONS = 2;
export const AUTOMATION_POLL_MAX_OPTIONS = 12;
export const AUTOMATION_POLL_NAME_MAX_LENGTH = 100;
export const AUTOMATION_POLL_OPTION_MAX_LENGTH = 100;

/** Most fixed forward recipients one rule may name (plus at most one rotator pick). */
export const AUTOMATION_FORWARD_MAX_RECIPIENTS = 20;

const CONDITIONS_DESCRIPTION =
  'Match conditions in the webhook filter format (message family: sender, recipient, body, type, ' +
  'isGroup, fromMe, hasMedia, mentions). Body conditions accept contains/equals/startsWith/endsWith ' +
  'and a keyword list (string[]) matching any keyword. Conditions combine with AND unless logic: "or" ' +
  'is set. Omitted or empty means the rule matches every inbound message. Shape: ' +
  '{ conditions: [{ field, operator, value }], logic?: "and" | "or" } — `conditions` is an ARRAY of ' +
  '{ field, operator, value } objects, not a per-field map like { body: { contains: [...] } }.';

/** A valid conditions payload, shown as the OpenAPI example so the array shape is unambiguous. */
export const CONDITIONS_EXAMPLE = {
  conditions: [{ field: 'body', operator: 'contains', value: 'harga' }],
};

const RESPONSE_TYPE_DESCRIPTION =
  'How the rule answers: "text" sends replyText (or the quickReplyId text); "poll" sends a poll built ' +
  'from pollName/pollOptions. Poll rules cannot carry chaining or a quickReplyId.';

const REPLY_TEXT_DESCRIPTION =
  'Text sent back into the chat when the rule matches. Required for responseType "text" unless ' +
  'quickReplyId supplies the text; supports {{name}}/{{sender}} (sender name/number; legacy {name}/{sender} also works) and the chaining tokens.';

const POLL_NAME_DESCRIPTION =
  'Poll question for responseType "poll"; supports {{name}}/{{sender}} (legacy {name}/{sender} also works).';

const POLL_OPTIONS_DESCRIPTION =
  'Poll choices for responseType "poll" (2–12, non-empty); supports {{name}}/{{sender}} (legacy {name}/{sender} also works).';

const FORWARD_TO_DESCRIPTION =
  'Phone numbers the inbound message is forwarded to after the reply (normalized on save, max 20). ' +
  'Send [] or null for no fixed recipients.';

const FORWARD_ROTATOR_DESCRIPTION =
  'Rotator pool drawn once per forward, added to forwardTo. The pool must belong to the calling key ' +
  '(admins may reference any pool). Send null to clear.';

const QUICK_REPLY_DESCRIPTION =
  'Quick reply (same session) supplying the reply text at send time, so editing it changes future ' +
  'replies. A deleted quick reply falls back to replyText. Send null to clear.';

const COOLDOWN_DESCRIPTION =
  'Quiet period per chat, in seconds: after the rule replies in a chat it stays silent there for ' +
  'this long (default 60, 0 disables). This is the guard against two auto-repliers answering each ' +
  'other forever, so disable it knowingly.';

const CHAINING_DESCRIPTION =
  'Fonnte-style chaining menu: after this rule replies, the sender’s next message is read as a menu ' +
  'pick (number, label, ya/tidak, or menu/home/awal/0 to return to the start). The reply text may ' +
  'embed {choices}, {yn} and {home}; missing tokens are appended. {{name}}/{{sender}} are substituted with the sender name/number.';

export class ChainingChoiceDto {
  @ApiProperty({ description: 'Menu label shown in the numbered list', example: 'Info harga', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label!: string;

  @ApiPropertyOptional({
    description: 'Terminal reply sent when this choice is picked (ends the menu)',
    example: 'Katalog kami: https://example.com/katalog',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText?: string;

  @ApiPropertyOptional({
    description: 'Jump to this rule’s reply instead; the menu continues when that rule chains too',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  targetRuleId?: string;
}

export class ChainingYnSideDto {
  @ApiPropertyOptional({
    description: 'Terminal reply for this yes/no side (ends the menu)',
    example: 'Baik, kami proses sekarang.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText?: string;

  @ApiPropertyOptional({
    description: 'Jump to this rule’s reply for this yes/no side',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  targetRuleId?: string;
}

export class ChainingYnDto {
  @ApiPropertyOptional({
    description: 'What a “ya” answer does',
    type: ChainingYnSideDto,
    example: { replyText: 'Baik, kami proses sekarang.' },
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingYnSideDto)
  yes?: ChainingYnSideDto;

  @ApiPropertyOptional({
    description: 'What a “tidak” answer does',
    type: ChainingYnSideDto,
    example: { replyText: 'Baik, tidak apa-apa. Terima kasih!' },
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingYnSideDto)
  no?: ChainingYnSideDto;
}

export class ChainingConfigDto {
  @ApiPropertyOptional({
    description: 'Numbered menu choices (1–12); each needs replyText and/or targetRuleId',
    type: [ChainingChoiceDto],
    example: [{ label: 'Info harga', replyText: 'Harga mulai Rp10.000.' }],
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

  @ApiPropertyOptional({
    description: RESPONSE_TYPE_DESCRIPTION,
    enum: ['text', 'poll'],
    default: 'text',
    example: 'text',
  })
  @IsOptional()
  @IsIn(['text', 'poll'])
  responseType?: AutomationResponseType;

  @ApiPropertyOptional({
    description: REPLY_TEXT_DESCRIPTION,
    example: 'Thanks for reaching out — we reply within the hour.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText?: string;

  @ApiPropertyOptional({
    description: POLL_NAME_DESCRIPTION,
    example: 'Seberapa puas {{name}} dengan layanan kami?',
    maxLength: AUTOMATION_POLL_NAME_MAX_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(AUTOMATION_POLL_NAME_MAX_LENGTH)
  pollName?: string | null;

  @ApiPropertyOptional({
    description: POLL_OPTIONS_DESCRIPTION,
    type: [String],
    example: ['Puas', 'Biasa saja', 'Kecewa'],
    minItems: AUTOMATION_POLL_MIN_OPTIONS,
    maxItems: AUTOMATION_POLL_MAX_OPTIONS,
    nullable: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(AUTOMATION_POLL_MAX_OPTIONS)
  @IsString({ each: true })
  @MaxLength(AUTOMATION_POLL_OPTION_MAX_LENGTH, { each: true })
  pollOptions?: string[] | null;

  @ApiPropertyOptional({ description: 'Allow picking several poll choices', default: false, example: false })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  pollAllowMultipleAnswers?: boolean;

  @ApiPropertyOptional({
    description: FORWARD_TO_DESCRIPTION,
    type: [String],
    example: ['6281234567890'],
    maxItems: AUTOMATION_FORWARD_MAX_RECIPIENTS,
    nullable: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(AUTOMATION_FORWARD_MAX_RECIPIENTS)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  forwardTo?: string[] | null;

  @ApiPropertyOptional({
    description: FORWARD_ROTATOR_DESCRIPTION,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(36)
  forwardRotatorId?: string | null;

  @ApiPropertyOptional({
    description: QUICK_REPLY_DESCRIPTION,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(36)
  quickReplyId?: string | null;

  @ApiPropertyOptional({ description: CONDITIONS_DESCRIPTION, example: CONDITIONS_EXAMPLE })
  @IsOptional()
  @IsValidWebhookFilters()
  conditions?: WebhookFilters | null;

  @ApiPropertyOptional({
    description: COOLDOWN_DESCRIPTION,
    example: 60,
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

  @ApiPropertyOptional({ description: 'Whether the rule is active', default: true, example: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: CHAINING_DESCRIPTION,
    type: ChainingConfigDto,
    nullable: true,
    example: { choices: [{ label: 'Info harga', replyText: 'Harga mulai Rp10.000.' }] },
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingConfigDto)
  chaining?: ChainingConfigDto | null;
}

export class UpdateAutomationRuleDto {
  @ApiPropertyOptional({ description: 'Display name for the rule', example: 'Price enquiry', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: RESPONSE_TYPE_DESCRIPTION, enum: ['text', 'poll'], example: 'poll' })
  @IsOptional()
  @IsIn(['text', 'poll'])
  responseType?: AutomationResponseType;

  @ApiPropertyOptional({
    description: REPLY_TEXT_DESCRIPTION,
    example: 'Thanks for reaching out — we reply within the hour.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  replyText?: string;

  @ApiPropertyOptional({
    description: POLL_NAME_DESCRIPTION + ' Send null to clear.',
    example: 'Seberapa puas {{name}} dengan layanan kami?',
    maxLength: AUTOMATION_POLL_NAME_MAX_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(AUTOMATION_POLL_NAME_MAX_LENGTH)
  pollName?: string | null;

  @ApiPropertyOptional({
    description: POLL_OPTIONS_DESCRIPTION + ' Send null to clear.',
    type: [String],
    example: ['Puas', 'Biasa saja', 'Kecewa'],
    minItems: AUTOMATION_POLL_MIN_OPTIONS,
    maxItems: AUTOMATION_POLL_MAX_OPTIONS,
    nullable: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(AUTOMATION_POLL_MAX_OPTIONS)
  @IsString({ each: true })
  @MaxLength(AUTOMATION_POLL_OPTION_MAX_LENGTH, { each: true })
  pollOptions?: string[] | null;

  @ApiPropertyOptional({ description: 'Allow picking several poll choices', example: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  pollAllowMultipleAnswers?: boolean;

  @ApiPropertyOptional({
    description: FORWARD_TO_DESCRIPTION,
    type: [String],
    example: ['6281234567890'],
    maxItems: AUTOMATION_FORWARD_MAX_RECIPIENTS,
    nullable: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(AUTOMATION_FORWARD_MAX_RECIPIENTS)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  forwardTo?: string[] | null;

  @ApiPropertyOptional({
    description: FORWARD_ROTATOR_DESCRIPTION,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(36)
  forwardRotatorId?: string | null;

  @ApiPropertyOptional({
    description: QUICK_REPLY_DESCRIPTION,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(36)
  quickReplyId?: string | null;

  @ApiPropertyOptional({ description: CONDITIONS_DESCRIPTION, example: CONDITIONS_EXAMPLE })
  @IsOptional()
  @IsValidWebhookFilters()
  conditions?: WebhookFilters | null;

  @ApiPropertyOptional({
    description: COOLDOWN_DESCRIPTION,
    example: 120,
    minimum: 0,
    maximum: AUTOMATION_COOLDOWN_MAX_SECONDS,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(AUTOMATION_COOLDOWN_MAX_SECONDS)
  cooldownSeconds?: number;

  @ApiPropertyOptional({ description: 'Whether the rule is active', example: false })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: CHAINING_DESCRIPTION + ' Send null to remove the menu.',
    type: ChainingConfigDto,
    nullable: true,
    example: { yn: { yes: { replyText: 'Baik, kami proses sekarang.' } } },
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChainingConfigDto)
  chaining?: ChainingConfigDto | null;
}

export class AutomationRuleResponseDto {
  @ApiProperty({ description: 'Rule ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @Expose()
  id!: string;

  @ApiProperty({ description: 'Session (device) the rule listens on', example: 'my-bot' })
  @Expose()
  sessionId!: string;

  @ApiProperty({ description: 'Display name for the rule', example: 'Price enquiry' })
  @Expose()
  name!: string;

  @ApiProperty({ description: 'Whether the rule answers inbound messages', example: true })
  @Expose()
  enabled!: boolean;

  @ApiPropertyOptional({ description: CONDITIONS_DESCRIPTION, nullable: true, example: CONDITIONS_EXAMPLE })
  @Expose()
  conditions!: WebhookFilters | null;

  @ApiProperty({
    description: REPLY_TEXT_DESCRIPTION,
    example: 'Thanks for reaching out — we reply within the hour.',
  })
  @Expose()
  replyText!: string;

  @ApiProperty({ description: RESPONSE_TYPE_DESCRIPTION, enum: ['text', 'poll'], example: 'text' })
  @Expose()
  responseType!: AutomationResponseType;

  @ApiPropertyOptional({
    description: POLL_NAME_DESCRIPTION,
    nullable: true,
    example: 'Seberapa puas {{name}} dengan layanan kami?',
  })
  @Expose()
  pollName!: string | null;

  @ApiPropertyOptional({
    description: POLL_OPTIONS_DESCRIPTION,
    type: [String],
    nullable: true,
    example: ['Puas', 'Biasa saja', 'Kecewa'],
  })
  @Expose()
  pollOptions!: string[] | null;

  @ApiProperty({ description: 'Whether poll voters may pick several choices', example: false })
  @Expose()
  pollAllowMultipleAnswers!: boolean;

  @ApiPropertyOptional({
    description: FORWARD_TO_DESCRIPTION,
    type: [String],
    nullable: true,
    example: ['6281234567890'],
  })
  @Expose()
  forwardTo!: string[] | null;

  @ApiPropertyOptional({
    description: FORWARD_ROTATOR_DESCRIPTION,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @Expose()
  forwardRotatorId!: string | null;

  @ApiPropertyOptional({
    description: QUICK_REPLY_DESCRIPTION,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @Expose()
  quickReplyId!: string | null;

  @ApiPropertyOptional({
    description: CHAINING_DESCRIPTION,
    type: ChainingConfigDto,
    nullable: true,
    example: { choices: [{ label: 'Info harga', replyText: 'Harga mulai Rp10.000.' }] },
  })
  @Expose()
  chaining!: ChainingConfigDto | null;

  @ApiProperty({ description: COOLDOWN_DESCRIPTION, example: 60 })
  @Expose()
  cooldownSeconds!: number;

  @ApiProperty({ description: 'When the rule was created (ISO 8601)', example: '2026-12-09T10:00:00.000Z' })
  @Expose()
  createdAt!: Date;

  @ApiProperty({ description: 'When the rule was last updated (ISO 8601)', example: '2026-12-09T10:05:00.000Z' })
  @Expose()
  updatedAt!: Date;

  static fromEntity(rule: AutomationRule): AutomationRuleResponseDto {
    return plainToInstance(AutomationRuleResponseDto, rule, { excludeExtraneousValues: true });
  }
}
