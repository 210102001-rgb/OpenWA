import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsISO8601,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ToStrictNumber } from '../../../common/utils/strict-boolean';
import { MESSAGE_TEXT_MAX_LENGTH } from '../../message/dto/send-message.dto';
import { FollowUp } from '../entities/follow-up.entity';

/** Longest follow-up delay: one year. */
export const MAX_FOLLOW_UP_DELAY_MINUTES = 525_600;

export class CreateFollowUpDto {
  @ApiProperty({ description: 'Sending session (device)' })
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @ApiPropertyOptional({
    description: 'Recipient phones in any spelling (normalized server-side). Exactly one of phones/groupId.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10_000)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  phones?: string[];

  @ApiPropertyOptional({ description: 'Phonebook group whose contacts receive the follow-up' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  groupId?: string;

  @ApiProperty({
    description: 'Follow-up message text. Supports {name}/{var1} from the phonebook.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  message!: string;

  @ApiPropertyOptional({
    description: 'Delay before sending, in hours (fractions allowed). Exactly one of delayHours/delayMinutes.',
    minimum: 0.01,
    maximum: 8760,
    example: 24,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0.01)
  @Max(8760)
  delayHours?: number;

  @ApiPropertyOptional({
    description: 'Delay before sending, in whole minutes. Exactly one of delayHours/delayMinutes.',
    minimum: 1,
    maximum: MAX_FOLLOW_UP_DELAY_MINUTES,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(MAX_FOLLOW_UP_DELAY_MINUTES)
  delayMinutes?: number;

  @ApiPropertyOptional({ description: 'Country code for numbers without one (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;
}

export class UpdateFollowUpDto {
  @ApiPropertyOptional({
    description: 'New message text (pending follow-ups only)',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  message?: string;

  @ApiPropertyOptional({ description: 'New due time (ISO 8601); a past value sends on the next scheduler tick' })
  @IsOptional()
  @IsISO8601()
  dueAt?: string;

  @ApiPropertyOptional({
    description: 'Recompute dueAt as now + this many hours (instead of dueAt)',
    minimum: 0.01,
    maximum: 8760,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0.01)
  @Max(8760)
  delayHours?: number;

  @ApiPropertyOptional({
    description: 'Recompute dueAt as now + this many minutes (instead of dueAt)',
    minimum: 1,
    maximum: MAX_FOLLOW_UP_DELAY_MINUTES,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(MAX_FOLLOW_UP_DELAY_MINUTES)
  delayMinutes?: number;
}

export class FollowUpTargetsDto {
  @ApiPropertyOptional({ type: [String], description: 'Normalized recipient phones' })
  phones?: string[];

  @ApiPropertyOptional({ description: 'Phonebook group id' })
  groupId?: string;
}

export class FollowUpResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sessionId!: string;

  @ApiProperty({ type: FollowUpTargetsDto })
  targets!: FollowUpTargetsDto;

  @ApiProperty()
  message!: string;

  @ApiProperty()
  delayMinutes!: number;

  @ApiProperty({ description: 'When the follow-up sends (ISO 8601)' })
  dueAt!: string;

  @ApiProperty({ enum: ['pending', 'sent', 'failed', 'cancelled'] })
  status!: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Bulk batch created when it sent' })
  batchId!: string | null;

  @ApiProperty({ enum: ['standalone', 'send'] })
  source!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  sentAt!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(followUp: FollowUp): FollowUpResponseDto {
    return {
      id: followUp.id,
      sessionId: followUp.sessionId,
      targets: followUp.targets,
      message: followUp.message,
      delayMinutes: followUp.delayMinutes,
      dueAt: followUp.dueAt.toISOString(),
      status: followUp.status,
      batchId: followUp.batchId,
      source: followUp.source,
      sentAt: followUp.sentAt ? followUp.sentAt.toISOString() : null,
      createdAt: followUp.createdAt,
      updatedAt: followUp.updatedAt,
    };
  }
}

export class RunFollowUpResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['pending', 'sent', 'failed', 'cancelled'] })
  status!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  batchId!: string | null;
}
