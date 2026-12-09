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
  @ApiProperty({ description: 'Sending session (device)', example: 'my-bot' })
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @ApiPropertyOptional({
    description:
      'Recipient phones in any spelling (normalized and de-duplicated server-side, at most 10000). ' +
      'Exactly one of phones/groupId.',
    type: [String],
    example: ['081234567890', '081298765432'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10_000)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  phones?: string[];

  @ApiPropertyOptional({
    description:
      'Phonebook group whose contacts receive the follow-up (resolved when it fires, so later ' +
      'group edits apply). Exactly one of phones/groupId.',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  groupId?: string;

  @ApiProperty({
    description:
      'Follow-up message text. Supports template variables ({{key}}, e.g. {{name}}, {{status}}) filled per recipient from the phonebook; missing keys stay literal.',
    example: 'Halo {{name}}, pesananmu sudah siap diambil ya!',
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
    example: 30,
    minimum: 1,
    maximum: MAX_FOLLOW_UP_DELAY_MINUTES,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(MAX_FOLLOW_UP_DELAY_MINUTES)
  delayMinutes?: number;

  @ApiPropertyOptional({
    description: 'Country code applied to phones written without one (default 62)',
    example: '62',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;
}

export class UpdateFollowUpDto {
  @ApiPropertyOptional({
    description: 'New message text (pending follow-ups only; supports the same {{key}} template variables)',
    example: 'Halo {{name}}, pesananmu sudah siap diambil ya!',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  message?: string;

  @ApiPropertyOptional({
    description:
      'New due time (ISO 8601); a past value sends on the next scheduler tick. Mutually exclusive with a delay.',
    example: '2026-12-10T09:00:00.000Z',
  })
  @IsOptional()
  @IsISO8601()
  dueAt?: string;

  @ApiPropertyOptional({
    description: 'Recompute dueAt as now + this many hours (instead of dueAt; fractions allowed)',
    example: 2,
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
    example: 90,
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
  @ApiPropertyOptional({
    type: [String],
    description: 'Normalized recipient phones (set for phone-targeted follow-ups)',
    example: ['6281234567890', '6281298765432'],
  })
  phones?: string[];

  @ApiPropertyOptional({
    description: 'Phonebook group id (set for group-targeted follow-ups)',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  groupId?: string;
}

export class FollowUpResponseDto {
  @ApiProperty({ description: 'Follow-up ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  id!: string;

  @ApiProperty({ description: 'Sending session (device)', example: 'my-bot' })
  sessionId!: string;

  @ApiProperty({ description: 'Recipients: a normalized phone list or a phonebook group id', type: FollowUpTargetsDto })
  targets!: FollowUpTargetsDto;

  @ApiProperty({
    description: 'Message text ({{key}} variables are filled per recipient at send time)',
    example: 'Halo {{name}}, pesananmu sudah siap diambil ya!',
  })
  message!: string;

  @ApiProperty({
    description: 'Delay the follow-up was scheduled with, in whole minutes (dueAt is authoritative after edits)',
    example: 1440,
  })
  delayMinutes!: number;

  @ApiProperty({ description: 'When the follow-up sends (ISO 8601)', example: '2026-12-10T10:00:00.000Z' })
  dueAt!: string;

  @ApiProperty({
    description:
      'Lifecycle status: pending (waiting for dueAt), sent (bulk batch created), failed (send ' +
      'refused; terminal, not retried), cancelled (cancelled while pending).',
    enum: ['pending', 'sent', 'failed', 'cancelled'],
    example: 'pending',
  })
  status!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Bulk batch created when it sent (null until sent)',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  batchId!: string | null;

  @ApiProperty({
    description: 'How the follow-up was created: standalone (this API) or send (attached to a unified send)',
    enum: ['standalone', 'send'],
    example: 'standalone',
  })
  source!: string;

  @ApiPropertyOptional({
    description: 'When the send was claimed (ISO 8601; null until sent)',
    type: String,
    nullable: true,
    example: '2026-12-10T10:00:05.000Z',
  })
  sentAt!: string | null;

  @ApiProperty({ description: 'When the follow-up was scheduled (ISO 8601)', example: '2026-12-09T10:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'When the follow-up last changed (ISO 8601)', example: '2026-12-09T10:05:00.000Z' })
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
  @ApiProperty({ description: 'Follow-up ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  id!: string;

  @ApiProperty({
    description: 'Status after the run: sent when the batch was created, failed when the send was refused',
    enum: ['pending', 'sent', 'failed', 'cancelled'],
    example: 'sent',
  })
  status!: string;

  @ApiPropertyOptional({
    description: 'Bulk batch that carried the message (null when the run failed)',
    type: String,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  batchId!: string | null;
}
