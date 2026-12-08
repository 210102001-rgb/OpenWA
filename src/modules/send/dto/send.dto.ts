import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsArray,
  IsObject,
  IsIn,
  IsNumber,
  IsInt,
  MaxLength,
  Min,
  Max,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
  Matches,
  IsISO8601,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';

const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY_CODE_PATTERN = /^\d{1,4}$/;

export class SendTargetDto {
  @ApiProperty({ description: 'Recipient phone in any spelling; normalized server-side', example: '081234567890' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiPropertyOptional({ description: 'Recipient name (the {name} variable)', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Template variables, e.g. { var1: "Jakarta" } (Fonnte number|name|var1 parts)',
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;
}

export class SendPollDto {
  @ApiProperty({ description: 'Poll question (Fonnte "Message")', maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiProperty({ description: 'Poll choices (Fonnte "Choice 1..12")', type: [String], minItems: 2, maxItems: 12 })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  choices!: string[];

  @ApiPropertyOptional({ description: 'Fonnte "Select: Multiple" (default single choice)', default: false })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  multipleSelect?: boolean;
}

export class SendMessageDto {
  @ApiProperty({ description: 'Where the message comes from', enum: ['input', 'template', 'poll'] })
  @IsIn(['input', 'template', 'poll'])
  source!: 'input' | 'template' | 'poll';

  @ApiPropertyOptional({
    description: 'Message text (source input; caption when a file is attached). Supports {name}/{var1}.',
    maxLength: 4096,
  })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  @ApiPropertyOptional({ description: 'Text template id (source template)' })
  @IsOptional()
  @IsString()
  templateId?: string;

  @ApiPropertyOptional({ description: 'Poll template id (source poll)' })
  @IsOptional()
  @IsString()
  pollTemplateId?: string;

  @ApiPropertyOptional({ description: 'Inline poll (source poll, instead of pollTemplateId)', type: SendPollDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SendPollDto)
  poll?: SendPollDto;
}

export class SendFileDto {
  @ApiProperty({
    description: 'File origin: a URL, or a PDF generated from text (Fonnte ImakePDF)',
    enum: ['url', 'pdf'],
  })
  @IsIn(['url', 'pdf'])
  source!: 'url' | 'pdf';

  @ApiPropertyOptional({ description: 'Media/document URL (source url); type is picked by extension' })
  @IsOptional()
  @IsString()
  url?: string;

  @ApiPropertyOptional({
    description: 'Text rendered into the PDF (source pdf; defaults to the message text). Supports {name}/{var1}.',
    maxLength: 20000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  pdfText?: string;

  @ApiPropertyOptional({ description: 'Filename for documents/PDFs', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  filename?: string;
}

export class SendScheduleDto {
  @ApiProperty({ description: 'ISO 8601 datetime the send starts', example: '2026-12-06T01:00:00.000Z' })
  @IsISO8601()
  at!: string;

  @ApiPropertyOptional({
    description: 'Fonnte "Type Schedule: Split" window in minutes (0–10080)',
    minimum: 0,
    maximum: 10080,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0)
  @Max(10080)
  windowMinutes?: number;
}

export class RecurringSpecDto {
  @ApiProperty({ description: 'Recurring schedule name (unique per owner)', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ description: 'Repeat period', enum: ['daily', 'weekly', 'monthly', 'annually'] })
  @IsIn(['daily', 'weekly', 'monthly', 'annually'])
  period!: 'daily' | 'weekly' | 'monthly' | 'annually';

  @ApiPropertyOptional({
    description: 'Weekly: weekdays 0 (Sunday) – 6 (Saturday)',
    type: [Number],
    example: [1, 3],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @ApiPropertyOptional({ description: 'Monthly: day of month 1–31 (clamped to month length)', minimum: 1, maximum: 31 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(31)
  dayOfMonth?: number;

  @ApiProperty({ description: 'Local time of day HH:mm', example: '09:00' })
  @IsString()
  @Matches(TIME_OF_DAY_PATTERN)
  timeOfDay!: string;

  @ApiPropertyOptional({ description: 'IANA timezone (default Asia/Jakarta)', example: 'Asia/Jakarta' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ description: 'First eligible date YYYY-MM-DD (annually anchor)', example: '2026-12-10' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN)
  fromDate?: string;

  @ApiPropertyOptional({ description: 'Last eligible date YYYY-MM-DD', example: '2027-12-10' })
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN)
  toDate?: string;
}

export class SendFollowUpDto {
  @ApiProperty({
    description: 'Hours after the send (its scheduledAt when scheduled) when the follow-up goes out',
    minimum: 0.01,
    maximum: 8760,
    example: 24,
  })
  @ToStrictNumber()
  @IsNumber()
  @Min(0.01)
  @Max(8760)
  delayHours!: number;

  @ApiProperty({
    description: 'Follow-up message text. Supports {name}/{var1} per recipient.',
    maxLength: 4096,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  message!: string;
}

export class WaGroupTargetDto {
  @ApiProperty({ description: 'Session whose WhatsApp group supplies the participants' })
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @ApiProperty({ description: 'WhatsApp group id (e.g. 120363000000000000@g.us)' })
  @IsString()
  @IsNotEmpty()
  groupId!: string;
}

export class WaContactsTargetDto {
  @ApiProperty({ description: 'Session whose WhatsApp contacts supply the recipients' })
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @ApiProperty({
    description: 'WhatsApp contact ids from that session (e.g. 6281234567890@c.us), 1–10000',
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10000)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  contactIds!: string[];
}

export class UnifiedSendDto {
  @ApiProperty({ description: 'Sending sessions (devices), 1–20', type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  sessionIds!: string[];

  @ApiPropertyOptional({
    description: 'Per-session send weights for distribution (default 1 each)',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  @IsOptional()
  @IsObject()
  sessionWeights?: Record<string, number>;

  @ApiProperty({
    description: 'Where recipients come from',
    enum: ['input', 'contacts', 'group', 'waGroup', 'waContacts', 'spreadsheet'],
  })
  @IsIn(['input', 'contacts', 'group', 'waGroup', 'waContacts', 'spreadsheet'])
  targetSource!: 'input' | 'contacts' | 'group' | 'waGroup' | 'waContacts' | 'spreadsheet';

  @ApiPropertyOptional({ description: 'Explicit recipients (targetSource input)', type: [SendTargetDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SendTargetDto)
  targets?: SendTargetDto[];

  @ApiPropertyOptional({ description: 'Phonebook contact ids (targetSource contacts)', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  contactIds?: string[];

  @ApiPropertyOptional({ description: 'Phonebook group id (targetSource group)' })
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiPropertyOptional({ description: 'WhatsApp group participants (targetSource waGroup)', type: WaGroupTargetDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => WaGroupTargetDto)
  waGroup?: WaGroupTargetDto;

  @ApiPropertyOptional({
    description: 'WhatsApp address-book contacts of a session (targetSource waContacts)',
    type: WaContactsTargetDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => WaContactsTargetDto)
  waContacts?: WaContactsTargetDto;

  @ApiPropertyOptional({
    description: 'Public Google Sheets URL or direct https CSV URL (targetSource spreadsheet)',
  })
  @IsOptional()
  @IsString()
  spreadsheetUrl?: string;

  @ApiPropertyOptional({ description: 'Country code for numbers without one (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @Matches(COUNTRY_CODE_PATTERN)
  countryCode?: string;

  @ApiProperty({ description: 'The message to send', type: SendMessageDto })
  @ValidateNested()
  @Type(() => SendMessageDto)
  message!: SendMessageDto;

  @ApiPropertyOptional({ description: 'Optional attachment (URL media/document or generated PDF)', type: SendFileDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SendFileDto)
  file?: SendFileDto;

  @ApiPropertyOptional({ description: 'Max recipients after dedupe (Fonnte Limitation)', minimum: 1 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  limitation?: number;

  @ApiPropertyOptional({
    description: 'Delay between messages in ms (Fonnte Delay; default 3000)',
    minimum: 1000,
    maximum: 600000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(1000)
  @Max(600000)
  delayMs?: number;

  @ApiPropertyOptional({
    description: 'Upper bound of the random delay (Fonnte "Delay To"); must be ≥ delayMs',
    minimum: 1000,
    maximum: 600000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(1000)
  @Max(600000)
  delayToMs?: number;

  @ApiPropertyOptional({ description: 'Fonnte "Typing": show a typing indicator before each send', default: false })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  simulateTyping?: boolean;

  @ApiPropertyOptional({ description: 'Schedule the send (Fonnte schedule + split)', type: SendScheduleDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SendScheduleDto)
  schedule?: SendScheduleDto;

  @ApiPropertyOptional({
    description: 'Make this a recurring send instead of sending now (creates a recurring schedule)',
    type: RecurringSpecDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => RecurringSpecDto)
  recurring?: RecurringSpecDto;

  @ApiPropertyOptional({
    description:
      'Fonnte Follow Up: after this send, send one more message to the same recipients after a delay ' +
      '(anchored to schedule.at when scheduled). One follow-up per session batch.',
    type: SendFollowUpDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SendFollowUpDto)
  followUp?: SendFollowUpDto;
}

export class CreateRecurringScheduleDto extends RecurringSpecDto {
  @ApiProperty({
    description: 'The unified-send body replayed on every run (without recurring/schedule)',
    type: UnifiedSendDto,
  })
  @ValidateNested()
  @Type(() => UnifiedSendDto)
  payload!: UnifiedSendDto;
}

export class UpdateRecurringScheduleDto {
  @ApiPropertyOptional({ description: 'Schedule name', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Enable or disable the schedule (re-enabling recomputes nextRunAt)' })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UnifiedSendBatchDto {
  @ApiProperty()
  sessionId!: string;

  @ApiProperty()
  batchId!: string;

  @ApiProperty()
  status!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  scheduledAt!: string | null;

  @ApiProperty()
  targetCount!: number;
}

export class UnifiedSendResponseDto {
  @ApiPropertyOptional({ type: [UnifiedSendBatchDto], description: 'One batch per sending session' })
  batches?: UnifiedSendBatchDto[];

  @ApiPropertyOptional({ description: 'Set when a recurring schedule was created instead of sending now' })
  recurringScheduleId?: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Next recurring run (ISO 8601)' })
  nextRunAt?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'Follow-up ids created from the followUp attachment (one per session batch)',
  })
  followUpIds?: string[];

  @ApiProperty({ description: 'Recipients resolved (after dedupe and limitation)' })
  totalTargets!: number;
}

export class RecurringScheduleResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  period!: string;

  @ApiPropertyOptional({ type: [Number], nullable: true })
  daysOfWeek!: number[] | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  dayOfMonth!: number | null;

  @ApiProperty()
  timeOfDay!: string;

  @ApiProperty()
  timezone!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  fromDate!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  toDate!: string | null;

  @ApiPropertyOptional({ description: 'The replayed unified-send payload (detail view only)' })
  payload?: Record<string, unknown>;

  @ApiProperty()
  enabled!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  nextRunAt!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  lastRunAt!: string | null;

  @ApiProperty({ type: [String] })
  lastBatchIds!: string[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class RunRecurringScheduleResponseDto {
  @ApiProperty({ type: [String], description: 'Bulk batch ids created by this run' })
  batchIds!: string[];
}
