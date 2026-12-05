import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ToStrictBoolean } from '../../../common/utils/strict-boolean';
import { MESSAGE_TEXT_MAX_LENGTH } from '../../message/dto/send-message.dto';
import { SubmissionForm, SubmissionQuestion } from '../entities/submission-form.entity';
import { SubmissionResponse } from '../entities/submission-response.entity';

export const MAX_SUBMISSION_QUESTIONS = 20;
export const MAX_SUBMISSION_CHOICES = 12;
export const MAX_SUBMISSION_ADMINS = 20;

export class SubmissionQuestionDto {
  @ApiProperty({ description: 'Question text sent to the respondent', maxLength: 1000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  text!: string;

  @ApiProperty({ description: 'Free-text answer or pick-from-choices', enum: ['text', 'choice'] })
  @IsIn(['text', 'choice'])
  type!: 'text' | 'choice';

  @ApiPropertyOptional({
    description: 'Options for choice questions (2–12); answered by number or label',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(MAX_SUBMISSION_CHOICES)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  choices?: string[];
}

export class CreateSubmissionFormDto {
  @ApiProperty({ description: 'Session (device) the form listens on' })
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @ApiProperty({ description: 'Form name', example: 'Pendaftaran member', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ description: 'Keyword that starts the form', example: 'daftar', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  keyword!: string;

  @ApiPropertyOptional({
    description: 'Keyword match: whole message equals (exact) or contains the keyword',
    enum: ['exact', 'contains'],
    default: 'exact',
  })
  @IsOptional()
  @IsIn(['exact', 'contains'])
  matchLogic?: 'exact' | 'contains';

  @ApiProperty({
    description: 'Opening message sent before question 1. Supports {name}/{sender}.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  opening!: string;

  @ApiProperty({ description: 'Questions in order (1–20)', type: [SubmissionQuestionDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SUBMISSION_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => SubmissionQuestionDto)
  questions!: SubmissionQuestionDto[];

  @ApiProperty({
    description: 'Closing message after the last answer. Supports {name}/{sender}.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  closing!: string;

  @ApiProperty({
    description: 'Message sent when the respondent cancels',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  cancelMessage!: string;

  @ApiPropertyOptional({ description: 'Word that cancels the form mid-way', default: 'batal', maxLength: 50 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  cancelKeyword?: string;

  @ApiPropertyOptional({
    description: 'Admin phone numbers notified with a summary on completion (normalized server-side)',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SUBMISSION_ADMINS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  adminNumbers?: string[];

  @ApiPropertyOptional({
    description: 'Completion webhook URL (http/https). Receives a JSON POST per completed response.',
    maxLength: 2048,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  webhookUrl?: string;

  @ApiPropertyOptional({ description: 'Phonebook group the respondent is saved into on completion' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  saveToGroupId?: string;

  @ApiPropertyOptional({ description: 'Country code for adminNumbers without one (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;

  @ApiPropertyOptional({ description: 'Whether the form trigger is active', default: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateSubmissionFormDto {
  @ApiPropertyOptional({ description: 'Session (device) the form listens on' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sessionId?: string;

  @ApiPropertyOptional({ description: 'Form name', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Keyword that starts the form', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  keyword?: string;

  @ApiPropertyOptional({ description: 'Keyword match logic', enum: ['exact', 'contains'] })
  @IsOptional()
  @IsIn(['exact', 'contains'])
  matchLogic?: 'exact' | 'contains';

  @ApiPropertyOptional({ description: 'Opening message', maxLength: MESSAGE_TEXT_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  opening?: string;

  @ApiPropertyOptional({ description: 'Questions in order (1–20)', type: [SubmissionQuestionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SUBMISSION_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => SubmissionQuestionDto)
  questions?: SubmissionQuestionDto[];

  @ApiPropertyOptional({ description: 'Closing message', maxLength: MESSAGE_TEXT_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  closing?: string;

  @ApiPropertyOptional({ description: 'Cancel message', maxLength: MESSAGE_TEXT_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  cancelMessage?: string;

  @ApiPropertyOptional({ description: 'Cancel keyword', maxLength: 50 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  cancelKeyword?: string;

  @ApiPropertyOptional({ description: 'Admin numbers notified on completion', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SUBMISSION_ADMINS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  adminNumbers?: string[];

  @ApiPropertyOptional({
    description: 'Completion webhook URL (http/https); send null to clear',
    maxLength: 2048,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  webhookUrl?: string | null;

  @ApiPropertyOptional({ description: 'Phonebook group saved into on completion; send null to clear', nullable: true })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  saveToGroupId?: string | null;

  @ApiPropertyOptional({ description: 'Country code for adminNumbers without one (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;

  @ApiPropertyOptional({ description: 'Whether the form trigger is active' })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;
}

export class StartSubmissionDto {
  @ApiProperty({ description: 'Respondent phone in any spelling; normalized server-side', example: '081234567890' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiPropertyOptional({ description: 'Respondent name (the {name} variable)', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Country code for numbers without one (default 62)', example: '62' })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;
}

export class SubmissionFormResponseDto {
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
  keyword!: string;

  @ApiProperty()
  @Expose()
  matchLogic!: string;

  @ApiProperty()
  @Expose()
  opening!: string;

  @ApiProperty({ type: [SubmissionQuestionDto] })
  @Expose()
  questions!: SubmissionQuestion[];

  @ApiProperty()
  @Expose()
  closing!: string;

  @ApiProperty()
  @Expose()
  cancelMessage!: string;

  @ApiProperty()
  @Expose()
  cancelKeyword!: string;

  @ApiProperty({ type: [String] })
  @Expose()
  adminNumbers!: string[];

  @ApiPropertyOptional({ type: String, nullable: true })
  @Expose()
  webhookUrl!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Expose()
  saveToGroupId!: string | null;

  @ApiProperty()
  @Expose()
  enabled!: boolean;

  @ApiProperty()
  @Expose()
  createdAt!: Date;

  @ApiProperty()
  @Expose()
  updatedAt!: Date;

  static fromEntity(form: SubmissionForm): SubmissionFormResponseDto {
    return plainToInstance(SubmissionFormResponseDto, form, { excludeExtraneousValues: true });
  }
}

export class SubmissionAnswerDto {
  @ApiProperty()
  question!: string;

  @ApiProperty()
  answer!: string;
}

export class SubmissionResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  formId!: string;

  @ApiProperty()
  sessionId!: string;

  @ApiProperty()
  senderPhone!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  senderName!: string | null;

  @ApiProperty({ type: [SubmissionAnswerDto] })
  answers!: SubmissionAnswerDto[];

  @ApiProperty()
  completedAt!: Date;

  static fromEntity(response: SubmissionResponse): SubmissionResponseDto {
    return {
      id: response.id,
      formId: response.formId,
      sessionId: response.sessionId,
      senderPhone: response.senderPhone,
      senderName: response.senderName,
      answers: response.answers,
      completedAt: response.completedAt,
    };
  }
}

export class SubmissionResponseListDto {
  @ApiProperty({ type: [SubmissionResponseDto] })
  data!: SubmissionResponseDto[];

  @ApiProperty()
  total!: number;
}

export class StartSubmissionResponseDto {
  @ApiProperty({ description: 'Conversation state id tracking this run' })
  stateId!: string;

  @ApiProperty()
  formId!: string;

  @ApiProperty()
  senderPhone!: string;

  @ApiProperty({ description: 'Number of questions the respondent will be asked' })
  questionCount!: number;
}
