import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsIn,
  IsArray,
  IsObject,
  IsOptional,
  IsNumber,
  IsBoolean,
  ValidateNested,
  MaxLength,
  Min,
  Max,
  IsISO8601,
  ArrayMinSize,
  ArrayMaxSize,
  IsNotEmpty,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';

class BulkMediaDto {
  @ApiPropertyOptional({ description: 'Media URL (http/https)' })
  @IsOptional()
  @IsString()
  url?: string;

  @ApiPropertyOptional({ description: 'Base64-encoded media data' })
  @IsOptional()
  @IsString()
  base64?: string;

  @ApiPropertyOptional({ description: 'Media MIME type' })
  @IsOptional()
  @IsString()
  mimetype?: string;

  @ApiPropertyOptional({ description: 'Filename (documents only)' })
  @IsOptional()
  @IsString()
  filename?: string;

  @ApiPropertyOptional({ description: 'Audio only: send as a WhatsApp voice note (PTT)' })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  ptt?: boolean;
}

class BulkPollDto {
  @ApiProperty({ description: 'Poll question (Fonnte "Message")', maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiProperty({
    description: 'Poll choices (Fonnte "Choice 1..12")',
    type: [String],
    minItems: 2,
    maxItems: 12,
  })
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

class BulkPdfDto {
  @ApiProperty({
    description: 'Text rendered into a generated PDF document (Fonnte ImakePDF). Supports {name}/{var1} variables.',
    maxLength: 20000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  text!: string;

  @ApiPropertyOptional({ description: 'PDF filename (default document.pdf)', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  filename?: string;
}

class BulkMessageContentDto {
  @ApiPropertyOptional({ description: 'Text content for text messages', maxLength: 4096 })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  text?: string;

  // Typed nested DTOs (not bare object literals) so the global ValidationPipe's whitelist /
  // forbidNonWhitelisted actually reaches their fields — otherwise unknown props inside a media
  // object pass straight through and are persisted verbatim.
  @ApiPropertyOptional({ description: 'Image URL or base64', type: BulkMediaDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkMediaDto)
  image?: BulkMediaDto;

  @ApiPropertyOptional({ description: 'Video URL or base64', type: BulkMediaDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkMediaDto)
  video?: BulkMediaDto;

  @ApiPropertyOptional({ description: 'Audio URL or base64', type: BulkMediaDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkMediaDto)
  audio?: BulkMediaDto;

  @ApiPropertyOptional({ description: 'Document URL or base64', type: BulkMediaDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkMediaDto)
  document?: BulkMediaDto;

  @ApiPropertyOptional({ description: 'Caption for media messages', maxLength: 1024 })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  caption?: string;

  @ApiPropertyOptional({ description: 'Poll content (type poll)', type: BulkPollDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkPollDto)
  poll?: BulkPollDto;

  @ApiPropertyOptional({
    description: 'Generate a PDF from text and send it as the document (type document, Fonnte ImakePDF)',
    type: BulkPdfDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkPdfDto)
  pdf?: BulkPdfDto;
}

class BulkMessageItemDto {
  @ApiProperty({ description: 'Recipient chat ID', example: '628123456789@c.us' })
  @IsString()
  chatId!: string;

  @ApiProperty({ description: 'Message type', enum: ['text', 'image', 'video', 'audio', 'document', 'poll'] })
  @IsIn(['text', 'image', 'video', 'audio', 'document', 'poll'])
  type!: 'text' | 'image' | 'video' | 'audio' | 'document' | 'poll';

  @ApiProperty({ description: 'Message content based on type' })
  @ValidateNested()
  @Type(() => BulkMessageContentDto)
  content!: BulkMessageContentDto;

  @ApiPropertyOptional({ description: 'Variables for template substitution' })
  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;
}

class BulkMessageOptionsDto {
  @ApiPropertyOptional({ description: 'Delay between messages in ms (min: 1000, default: 3000)', default: 3000 })
  @IsOptional()
  @IsNumber()
  @Min(1000)
  @Max(60000)
  delayBetweenMessages?: number;

  @ApiPropertyOptional({ description: 'Add random 0-2s to delay', default: true })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  randomizeDelay?: boolean;

  @ApiPropertyOptional({ description: 'Stop batch on first error', default: false })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  stopOnError?: boolean;

  @ApiPropertyOptional({
    description:
      'Batas bawah jeda acak antar pesan (ms). Harus dikirim bersama maxDelay. Jika keduanya diisi, delayBetweenMessages dan randomizeDelay diabaikan.',
    minimum: 1000,
    maximum: 120000,
    example: 30000,
  })
  @IsOptional()
  @IsNumber()
  @Min(1000)
  @Max(120000)
  minDelay?: number;

  @ApiPropertyOptional({
    description: 'Batas atas jeda acak antar pesan (ms). Harus dikirim bersama minDelay.',
    minimum: 1000,
    maximum: 120000,
    example: 50000,
  })
  @IsOptional()
  @IsNumber()
  @Min(1000)
  @Max(120000)
  maxDelay?: number;

  @ApiPropertyOptional({
    description:
      'Jeda (ms) sebelum batch ini mulai bila harus menunggu batch lain di session yang sama. Kosong = pakai env.',
    minimum: 0,
    maximum: 600000,
    example: 120000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0)
  @Max(600000)
  batchGapMs?: number;

  @ApiPropertyOptional({
    description:
      'ISO 8601 datetime when the batch should start (Fonnte schedule). A future value parks the batch as "scheduled" until due; a past/omitted value sends immediately.',
    example: '2026-12-06T01:00:00.000Z',
  })
  @IsOptional()
  @IsISO8601()
  scheduleAt?: string;

  @ApiPropertyOptional({
    description:
      'Fonnte "Type Schedule: Split" window in minutes (0–10080). Sends are spread across [scheduleAt, scheduleAt + window].',
    minimum: 0,
    maximum: 10080,
    example: 60,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0)
  @Max(10080)
  scheduleWindowMinutes?: number;

  @ApiPropertyOptional({
    description: 'Fonnte "Typing": show a typing indicator before each text/captioned-media send',
    default: false,
  })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  simulateTyping?: boolean;
}

export class SendBulkMessageDto {
  @ApiPropertyOptional({ description: 'Custom batch ID (auto-generated if not provided)' })
  @IsOptional()
  @IsString()
  batchId?: string;

  @ApiProperty({
    description:
      'Array of messages (no per-request cap; exact duplicate entries are collapsed — first occurrence wins)',
    type: [BulkMessageItemDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BulkMessageItemDto)
  messages!: BulkMessageItemDto[];

  @ApiPropertyOptional({ description: 'Batch processing options' })
  @IsOptional()
  @ValidateNested()
  @Type(() => BulkMessageOptionsDto)
  options?: BulkMessageOptionsDto;
}

export class BulkMessageResponseDto {
  @ApiProperty()
  batchId!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty()
  totalMessages!: number;

  @ApiPropertyOptional()
  estimatedCompletionTime?: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'When a scheduled batch becomes due' })
  scheduledAt?: string | null;

  @ApiProperty()
  statusUrl!: string;
}

export class RescheduleBulkDto {
  @ApiProperty({
    description: 'New ISO 8601 datetime for the scheduled batch',
    example: '2026-12-07T01:00:00.000Z',
  })
  @IsISO8601()
  scheduleAt!: string;
}
