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
  @ApiProperty({
    description:
      'Question text sent to the respondent (supports {{name}}/{{sender}}; legacy {name}/{sender} also works)',
    example: 'Siapa nama lengkap kamu?',
    maxLength: 1000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  text!: string;

  @ApiProperty({
    description: 'Free-text answer ("text") or pick-from-choices ("choice", rendered as a numbered list)',
    enum: ['text', 'choice'],
    example: 'text',
  })
  @IsIn(['text', 'choice'])
  type!: 'text' | 'choice';

  @ApiPropertyOptional({
    description:
      'Options for choice questions (2–12, trimmed on save; ignored for text questions). The ' +
      'respondent answers with the option number or its label; anything else re-asks the question.',
    type: [String],
    example: ['Basic', 'Premium'],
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
  @ApiProperty({ description: 'Session (device) the form listens on', example: 'my-bot' })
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
    description: 'Keyword match: whole message equals (exact) or contains the keyword (case-insensitive)',
    enum: ['exact', 'contains'],
    default: 'exact',
    example: 'exact',
  })
  @IsOptional()
  @IsIn(['exact', 'contains'])
  matchLogic?: 'exact' | 'contains';

  @ApiProperty({
    description:
      'Opening message sent before question 1. Supports {{name}}/{{sender}} (legacy {name}/{sender} also works).',
    example: 'Halo {{name}}! Kami tanya beberapa hal untuk pendaftaran ya.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  opening!: string;

  @ApiProperty({
    description: 'Questions in order (1–20), asked one at a time',
    type: [SubmissionQuestionDto],
    example: [
      { text: 'Siapa nama lengkap kamu?', type: 'text' },
      { text: 'Pilih paket member:', type: 'choice', choices: ['Basic', 'Premium'] },
    ],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SUBMISSION_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => SubmissionQuestionDto)
  questions!: SubmissionQuestionDto[];

  @ApiProperty({
    description:
      'Closing message after the last answer. Supports {{name}}/{{sender}} (legacy {name}/{sender} also works).',
    example: 'Terima kasih, pendaftaranmu kami terima!',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  closing!: string;

  @ApiProperty({
    description: 'Message sent when the respondent cancels with the cancel keyword',
    example: 'Pendaftaran dibatalkan. Ketik "daftar" untuk mulai lagi.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  cancelMessage!: string;

  @ApiPropertyOptional({
    description: 'Word that cancels the form mid-way (case-insensitive exact match; blank falls back to "batal")',
    example: 'batal',
    default: 'batal',
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  cancelKeyword?: string;

  @ApiPropertyOptional({
    description:
      'Admin phone numbers notified with an answer summary on completion (normalized and ' +
      'de-duplicated server-side, at most 20)',
    type: [String],
    example: ['081234567890'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SUBMISSION_ADMINS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  adminNumbers?: string[];

  @ApiPropertyOptional({
    description:
      'Completion webhook URL (http/https, SSRF-guarded at delivery). Receives a JSON POST per ' +
      'completed response: { formId, formName, sessionId, sender, answers, completedAt }. Delivery ' +
      'is fire-and-forget — failures are only logged.',
    example: 'https://example.com/hooks/submissions',
    maxLength: 2048,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  webhookUrl?: string;

  @ApiPropertyOptional({
    description:
      'Phonebook group the respondent is saved into on completion (answers become the contact ' +
      'variables var1..varN; the group must belong to the caller)',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  saveToGroupId?: string;

  @ApiPropertyOptional({
    description: 'Country code applied to adminNumbers written without one (default 62)',
    example: '62',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;

  @ApiPropertyOptional({
    description: 'Whether the keyword trigger is active (API and flow starts work either way)',
    example: true,
    default: true,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateSubmissionFormDto {
  @ApiPropertyOptional({ description: 'Session (device) the form listens on', example: 'my-bot' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sessionId?: string;

  @ApiPropertyOptional({ description: 'Form name', example: 'Pendaftaran member', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Keyword that starts the form', example: 'daftar', maxLength: 100 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  keyword?: string;

  @ApiPropertyOptional({
    description: 'Keyword match: whole message equals (exact) or contains the keyword (case-insensitive)',
    enum: ['exact', 'contains'],
    example: 'contains',
  })
  @IsOptional()
  @IsIn(['exact', 'contains'])
  matchLogic?: 'exact' | 'contains';

  @ApiPropertyOptional({
    description: 'Opening message sent before question 1 (supports {{name}}/{{sender}})',
    example: 'Halo {{name}}! Kami tanya beberapa hal untuk pendaftaran ya.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  opening?: string;

  @ApiPropertyOptional({
    description: 'Questions in order (1–20); replaces the whole list',
    type: [SubmissionQuestionDto],
    example: [{ text: 'Siapa nama lengkap kamu?', type: 'text' }],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SUBMISSION_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => SubmissionQuestionDto)
  questions?: SubmissionQuestionDto[];

  @ApiPropertyOptional({
    description: 'Closing message after the last answer (supports {{name}}/{{sender}})',
    example: 'Terima kasih, pendaftaranmu kami terima!',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  closing?: string;

  @ApiPropertyOptional({
    description: 'Message sent when the respondent cancels with the cancel keyword',
    example: 'Pendaftaran dibatalkan. Ketik "daftar" untuk mulai lagi.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  cancelMessage?: string;

  @ApiPropertyOptional({
    description: 'Word that cancels the form mid-way (blank falls back to "batal")',
    example: 'batal',
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  cancelKeyword?: string;

  @ApiPropertyOptional({
    description: 'Admin numbers notified with an answer summary on completion (normalized server-side)',
    type: [String],
    example: ['081234567890'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SUBMISSION_ADMINS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  adminNumbers?: string[];

  @ApiPropertyOptional({
    description: 'Completion webhook URL (http/https); send null to clear',
    example: 'https://example.com/hooks/submissions',
    maxLength: 2048,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  webhookUrl?: string | null;

  @ApiPropertyOptional({
    description: 'Phonebook group the respondent is saved into on completion; send null to clear',
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  saveToGroupId?: string | null;

  @ApiPropertyOptional({
    description: 'Country code applied to adminNumbers written without one (default 62)',
    example: '62',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;

  @ApiPropertyOptional({
    description: 'Whether the keyword trigger is active (API and flow starts work either way)',
    example: false,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;
}

export class StartSubmissionDto {
  @ApiProperty({
    description: 'Respondent phone in any spelling; normalized server-side to international digits',
    example: '081234567890',
  })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiPropertyOptional({
    description: 'Respondent name (fills the {{name}} variable; the phone is used when omitted)',
    example: 'Budi',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Country code applied to a phone written without one (default 62)',
    example: '62',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4)
  countryCode?: string;
}

export class SubmissionFormResponseDto {
  @ApiProperty({ description: 'Form ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @Expose()
  id!: string;

  @ApiProperty({ description: 'Session (device) the form listens on', example: 'my-bot' })
  @Expose()
  sessionId!: string;

  @ApiProperty({ description: 'Form name', example: 'Pendaftaran member' })
  @Expose()
  name!: string;

  @ApiProperty({ description: 'Keyword that starts the form', example: 'daftar' })
  @Expose()
  keyword!: string;

  @ApiProperty({
    description: 'Keyword match: whole message equals (exact) or contains the keyword',
    enum: ['exact', 'contains'],
    example: 'exact',
  })
  @Expose()
  matchLogic!: string;

  @ApiProperty({
    description: 'Opening message sent before question 1',
    example: 'Halo {{name}}! Kami tanya beberapa hal untuk pendaftaran ya.',
  })
  @Expose()
  opening!: string;

  @ApiProperty({
    description: 'Questions in order (choice questions carry their stored choices)',
    type: [SubmissionQuestionDto],
  })
  @Expose()
  questions!: SubmissionQuestion[];

  @ApiProperty({
    description: 'Closing message after the last answer',
    example: 'Terima kasih, pendaftaranmu kami terima!',
  })
  @Expose()
  closing!: string;

  @ApiProperty({
    description: 'Message sent when the respondent cancels',
    example: 'Pendaftaran dibatalkan. Ketik "daftar" untuk mulai lagi.',
  })
  @Expose()
  cancelMessage!: string;

  @ApiProperty({ description: 'Word that cancels the form mid-way', example: 'batal' })
  @Expose()
  cancelKeyword!: string;

  @ApiProperty({
    description: 'Admin numbers notified on completion (stored normalized)',
    type: [String],
    example: ['6281234567890'],
  })
  @Expose()
  adminNumbers!: string[];

  @ApiPropertyOptional({
    description: 'Completion webhook URL, or null when unset',
    type: String,
    nullable: true,
    example: 'https://example.com/hooks/submissions',
  })
  @Expose()
  webhookUrl!: string | null;

  @ApiPropertyOptional({
    description: 'Phonebook group respondents are saved into on completion, or null when unset',
    type: String,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  @Expose()
  saveToGroupId!: string | null;

  @ApiProperty({ description: 'Whether the keyword trigger is active', example: true })
  @Expose()
  enabled!: boolean;

  @ApiProperty({ description: 'When the form was created (ISO 8601)', example: '2026-12-09T10:00:00.000Z' })
  @Expose()
  createdAt!: Date;

  @ApiProperty({ description: 'When the form was last updated (ISO 8601)', example: '2026-12-09T10:05:00.000Z' })
  @Expose()
  updatedAt!: Date;

  static fromEntity(form: SubmissionForm): SubmissionFormResponseDto {
    return plainToInstance(SubmissionFormResponseDto, form, { excludeExtraneousValues: true });
  }
}

export class SubmissionAnswerDto {
  @ApiProperty({
    description: 'Question text as asked (the stored snapshot, not the form’s current wording)',
    example: 'Siapa nama lengkap kamu?',
  })
  question!: string;

  @ApiProperty({
    description: 'Accepted answer (for choice questions, the chosen option label)',
    example: 'Budi Santoso',
  })
  answer!: string;
}

export class SubmissionResponseDto {
  @ApiProperty({ description: 'Response ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  id!: string;

  @ApiProperty({ description: 'Form this response belongs to (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  formId!: string;

  @ApiProperty({ description: 'Session the form ran on', example: 'my-bot' })
  sessionId!: string;

  @ApiProperty({ description: 'Respondent phone (normalized international digits)', example: '6281234567890' })
  senderPhone!: string;

  @ApiPropertyOptional({
    description: 'Respondent display name when known',
    type: String,
    nullable: true,
    example: 'Budi',
  })
  senderName!: string | null;

  @ApiProperty({ description: 'Question/answer pairs in question order', type: [SubmissionAnswerDto] })
  answers!: SubmissionAnswerDto[];

  @ApiProperty({
    description: 'When the last answer completed the form (ISO 8601)',
    example: '2026-12-09T10:03:00.000Z',
  })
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
  @ApiProperty({ description: 'Responses of this page, newest completion first', type: [SubmissionResponseDto] })
  data!: SubmissionResponseDto[];

  @ApiProperty({ description: 'Total completed responses for the form (for paging)', example: 42 })
  total!: number;
}

export class StartSubmissionResponseDto {
  @ApiProperty({
    description: 'Conversation state id tracking this run',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  stateId!: string;

  @ApiProperty({ description: 'Form that was started (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  formId!: string;

  @ApiProperty({ description: 'Respondent phone as normalized server-side', example: '6281234567890' })
  senderPhone!: string;

  @ApiProperty({ description: 'Number of questions the respondent will be asked', example: 2 })
  questionCount!: number;
}
