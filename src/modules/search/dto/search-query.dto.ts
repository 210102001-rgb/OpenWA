import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsEnum, IsNumber, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { MessageDirection } from '../../message/entities/message.entity';
import type { MessageType } from '../../../engine/interfaces/whatsapp-engine.interface';
import { ToStrictNumber } from '../../../common/utils/strict-boolean';

/**
 * Request shape for GET /search. Numeric fields are coerced from query-string strings via
 * `@Type(() => Number)` and then validated with `@IsNumber()` — so `?limit=abc` (Number('abc') →
 * NaN) fails `@IsNumber()` and surfaces as a 400 from the global ValidationPipe, never reaching the
 * provider as a NaN SQL param. `sessionIds` is intentionally absent: scope is injected by
 * SearchService from the caller's API-key allowedSessions (never user-supplied).
 */
export class SearchQueryDto {
  @ApiProperty({ description: 'Search term (required, non-empty)', example: 'invoice' })
  @IsString()
  @IsNotEmpty()
  q!: string;

  @ApiPropertyOptional({ description: 'Restrict to a single session', example: 'c0a7f2b4-9d3e-4a1b-8c5d-6e7f8091a2b3' })
  @IsOptional()
  @IsString()
  sessionId?: string;

  @ApiPropertyOptional({ description: 'Restrict to a single chat id', example: '628123456789@c.us' })
  @IsOptional()
  @IsString()
  chatId?: string;

  @ApiPropertyOptional({ description: 'Sender filter', example: '628123456789@c.us' })
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional({
    enum: MessageDirection,
    description: 'Only incoming or outgoing messages',
    example: MessageDirection.INCOMING,
  })
  @IsOptional()
  @IsEnum(MessageDirection)
  direction?: MessageDirection;

  @ApiPropertyOptional({ description: 'Message type filter (compared against stored messages.type)', example: 'text' })
  @IsOptional()
  @IsString()
  // `MessageType` is a string-literal union type alias, not a runtime enum, so @IsEnum can't validate
  // it. @IsString() accepts any string; the provider matches it against stored messages.type values.
  type?: MessageType;

  @ApiPropertyOptional({ description: 'Epoch-ms lower bound (inclusive)', type: Number, example: 1765200000000 })
  @ToStrictNumber()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  dateFrom?: number;

  @ApiPropertyOptional({ description: 'Epoch-ms upper bound (inclusive)', type: Number, example: 1765286400000 })
  @ToStrictNumber()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  dateTo?: number;

  @ApiPropertyOptional({ description: 'Max hits to return', type: Number, example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional({ description: 'Pagination offset', type: Number, example: 0 })
  @IsOptional()
  @ToStrictNumber()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  offset?: number;
}
