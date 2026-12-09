import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsArray,
  MaxLength,
  ArrayMinSize,
  ArrayMaxSize,
} from 'class-validator';
import { ToStrictBoolean } from '../../../common/utils/strict-boolean';

const NAME_MAX_LENGTH = 100;
const MESSAGE_MAX_LENGTH = 1024;
const CHOICE_MAX_LENGTH = 100;

export class CreatePollTemplateDto {
  @ApiProperty({
    description: 'Unique poll template name for the owner',
    example: 'survei-kepuasan',
    maxLength: NAME_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name!: string;

  @ApiProperty({
    description:
      'Poll question (Fonnte "Message"); supports {{name}}/{{var1}} placeholders (legacy {name} also works), filled per recipient at send time',
    example: 'Seberapa puas anda dengan layanan kami?',
    maxLength: MESSAGE_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_MAX_LENGTH)
  message!: string;

  @ApiProperty({
    description: 'Poll choices (Fonnte "Choice 1..12")',
    type: [String],
    minItems: 2,
    maxItems: 12,
    example: ['Sangat puas', 'Puas', 'Kurang puas'],
  })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(CHOICE_MAX_LENGTH, { each: true })
  choices!: string[];

  @ApiPropertyOptional({ description: 'Fonnte "Select: Multiple" (default single choice)', default: false })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  multipleSelect?: boolean;
}

export class UpdatePollTemplateDto {
  @ApiPropertyOptional({
    description: 'Poll template name (unique for the owner)',
    maxLength: NAME_MAX_LENGTH,
    example: 'survei-kepuasan',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  @ApiPropertyOptional({
    description: 'Poll question; supports {{key}} placeholders filled per recipient at send time',
    maxLength: MESSAGE_MAX_LENGTH,
    example: 'Seberapa puas anda dengan layanan kami?',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_MAX_LENGTH)
  message?: string;

  @ApiPropertyOptional({
    description: 'Poll choices (2–12, each non-empty, max 100 chars)',
    type: [String],
    minItems: 2,
    maxItems: 12,
    example: ['Sangat puas', 'Puas', 'Kurang puas'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(CHOICE_MAX_LENGTH, { each: true })
  choices?: string[];

  @ApiPropertyOptional({ description: 'Allow voters to pick several choices (default single choice)', example: false })
  @ToStrictBoolean()
  @IsOptional()
  @IsBoolean()
  multipleSelect?: boolean;
}

export class PollTemplateResponseDto {
  @ApiProperty({ description: 'Poll template ID', example: 'b1c2d3e4-f5a6-7890-bcde-f01234567890' })
  id!: string;

  @ApiProperty({ description: 'Poll template name (unique for the owner)', example: 'survei-kepuasan' })
  name!: string;

  @ApiProperty({
    description: 'Poll question, as stored (placeholders unrendered)',
    example: 'Seberapa puas anda dengan layanan kami?',
  })
  message!: string;

  @ApiProperty({ type: [String], description: 'Poll choices (2–12)', example: ['Sangat puas', 'Puas', 'Kurang puas'] })
  choices!: string[];

  @ApiProperty({ description: 'Whether voters may pick several choices', example: false })
  multipleSelect!: boolean;

  @ApiProperty({ description: 'Creation time (ISO 8601)', example: '2026-12-09T03:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update time (ISO 8601)', example: '2026-12-09T03:00:00.000Z' })
  updatedAt!: Date;
}
