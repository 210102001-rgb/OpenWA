import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ToStrictBoolean, ToStrictNumber } from '../../../common/utils/strict-boolean';
import { MESSAGE_TEXT_MAX_LENGTH } from '../../message/dto/send-message.dto';
import { AiProviderConfig } from '../entities/ai-provider-config.entity';
import { KnowledgeEntry } from '../entities/knowledge-entry.entity';
import { AiUsageLog } from '../entities/ai-usage-log.entity';

export const MAX_KNOWLEDGE_CONTENT_LENGTH = 200_000;
export const MAX_KNOWLEDGE_TAGS = 20;
export const AI_HISTORY_MAX = 50;

/** Non-blank: whitespace-only strings are a 400, not an empty value. */
const NON_BLANK = /\S/;

export class UpsertAiConfigDto {
  @ApiPropertyOptional({
    description: 'OpenAI-compatible base URL (http/https; SSRF-guarded). Required on first save.',
    example: 'https://omniroute.124-156-206-95.sslip.io/v1',
    maxLength: 2048,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(2048)
  baseUrl?: string;

  @ApiPropertyOptional({ description: 'Model name. Required on first save.', example: 'hermes-best', maxLength: 200 })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(200)
  model?: string;

  @ApiPropertyOptional({
    description: 'Provider API key (write-only: stored, never returned). Send null to clear.',
    writeOnly: true,
    nullable: true,
    maxLength: 512,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(512)
  apiKey?: string | null;

  @ApiPropertyOptional({ description: 'Sampling temperature 0–2', minimum: 0, maximum: 2, nullable: true })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0)
  @Max(2)
  temperature?: number | null;

  @ApiPropertyOptional({ description: 'Completion token cap', minimum: 1, maximum: 32768, nullable: true })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(32768)
  maxTokens?: number | null;

  @ApiPropertyOptional({
    description: 'Extra owner instruction prepended to the built-in knowledge-only system prompt',
    maxLength: 4000,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  systemPrompt?: string | null;

  @ApiPropertyOptional({ description: 'Reply sent when the AI cannot answer', maxLength: MESSAGE_TEXT_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  fallbackText?: string;

  @ApiPropertyOptional({
    description: 'Where a fallback summary is forwarded',
    enum: ['none', 'owner', 'rotator'],
    default: 'none',
  })
  @IsOptional()
  @IsIn(['none', 'owner', 'rotator'])
  forwardOnFallback?: 'none' | 'owner' | 'rotator';

  @ApiPropertyOptional({
    description: 'Rotator pool for forwardOnFallback=rotator; send null to clear',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  forwardRotatorId?: string | null;

  @ApiPropertyOptional({ description: 'Recent chat messages sent as history', default: 10, minimum: 0, maximum: 50 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(AI_HISTORY_MAX)
  historyWindow?: number;

  @ApiPropertyOptional({ description: 'Provider call deadline in ms', default: 30000, minimum: 1000, maximum: 120000 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1000)
  @Max(120000)
  timeoutMs?: number;

  @ApiPropertyOptional({
    description: 'Minimum retrieval score (0–1) for the best knowledge chunk',
    default: 0.2,
    minimum: 0,
    maximum: 1,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0)
  @Max(1)
  minScore?: number;

  @ApiPropertyOptional({ description: 'Knowledge chunks handed to the provider', default: 4, minimum: 1, maximum: 10 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(10)
  topK?: number;

  @ApiPropertyOptional({ description: 'Whether the AI pipeline answers at all', default: true })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;
}

export class AiConfigResponseDto {
  @ApiProperty({ description: 'False until the owner saves a provider config' })
  configured!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  baseUrl!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  model!: string | null;

  @ApiProperty({ description: 'Whether a provider key is stored (the key itself is never returned)' })
  apiKeySet!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Last 4 characters of the stored key' })
  apiKeyLast4!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  temperature!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  maxTokens!: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  systemPrompt!: string | null;

  @ApiProperty()
  fallbackText!: string;

  @ApiProperty({ enum: ['none', 'owner', 'rotator'] })
  forwardOnFallback!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  forwardRotatorId!: string | null;

  @ApiProperty()
  historyWindow!: number;

  @ApiProperty()
  timeoutMs!: number;

  @ApiProperty()
  minScore!: number;

  @ApiProperty()
  topK!: number;

  @ApiProperty()
  enabled!: boolean;

  @ApiPropertyOptional({ type: Date, nullable: true })
  createdAt!: Date | null;

  @ApiPropertyOptional({ type: Date, nullable: true })
  updatedAt!: Date | null;

  static fromEntity(config: AiProviderConfig | null): AiConfigResponseDto {
    if (!config) {
      return {
        configured: false,
        baseUrl: null,
        model: null,
        apiKeySet: false,
        apiKeyLast4: null,
        temperature: null,
        maxTokens: null,
        systemPrompt: null,
        fallbackText: '',
        forwardOnFallback: 'none',
        forwardRotatorId: null,
        historyWindow: 10,
        timeoutMs: 30000,
        minScore: 0.2,
        topK: 4,
        enabled: false,
        createdAt: null,
        updatedAt: null,
      };
    }
    return {
      configured: true,
      baseUrl: config.baseUrl,
      model: config.model,
      apiKeySet: Boolean(config.apiKey),
      apiKeyLast4: config.apiKey ? config.apiKey.slice(-4) : null,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      systemPrompt: config.systemPrompt,
      fallbackText: config.fallbackText,
      forwardOnFallback: config.forwardOnFallback,
      forwardRotatorId: config.forwardRotatorId,
      historyWindow: config.historyWindow,
      timeoutMs: config.timeoutMs,
      minScore: config.minScore,
      topK: config.topK,
      enabled: config.enabled,
      createdAt: config.createdAt,
      updatedAt: config.updatedAt,
    };
  }
}

export class AiPresetDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  baseUrl!: string;

  @ApiProperty()
  model!: string;
}

export class CreateKnowledgeEntryDto {
  @ApiProperty({ description: 'Entry title', maxLength: 200 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ description: 'Knowledge text (chunked at retrieval time)', maxLength: MAX_KNOWLEDGE_CONTENT_LENGTH })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(MAX_KNOWLEDGE_CONTENT_LENGTH)
  content!: string;

  @ApiPropertyOptional({ description: 'Free-form tags', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_KNOWLEDGE_TAGS)
  @IsString({ each: true })
  @Matches(NON_BLANK, { each: true })
  @MaxLength(50, { each: true })
  tags?: string[];
}

export class UpdateKnowledgeEntryDto {
  @ApiPropertyOptional({ description: 'Entry title', maxLength: 200 })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ description: 'Knowledge text', maxLength: MAX_KNOWLEDGE_CONTENT_LENGTH })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(MAX_KNOWLEDGE_CONTENT_LENGTH)
  content?: string;

  @ApiPropertyOptional({ description: 'Free-form tags', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_KNOWLEDGE_TAGS)
  @IsString({ each: true })
  @Matches(NON_BLANK, { each: true })
  @MaxLength(50, { each: true })
  tags?: string[];
}

export class KnowledgeEntryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(entry: KnowledgeEntry): KnowledgeEntryResponseDto {
    return {
      id: entry.id,
      title: entry.title,
      content: entry.content,
      tags: entry.tags,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    };
  }
}

export class SearchKnowledgeDto {
  @ApiProperty({ description: 'Question or keywords to retrieve against', maxLength: 2000 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(2000)
  query!: string;

  @ApiPropertyOptional({ description: 'Chunks to return', default: 4, minimum: 1, maximum: 10 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(10)
  topK?: number;
}

export class KnowledgeChunkDto {
  @ApiProperty()
  entryId!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ description: 'Retrieval score 0–1' })
  score!: number;

  @ApiProperty({ description: 'Chunk text (truncated for display)' })
  excerpt!: string;
}

export class SearchKnowledgeResponseDto {
  @ApiProperty({ type: [KnowledgeChunkDto] })
  chunks!: KnowledgeChunkDto[];
}

export class AiTestHistoryItemDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @ApiProperty({ maxLength: 4000 })
  @IsString()
  @MaxLength(4000)
  content!: string;
}

export class AiTestDto {
  @ApiProperty({ description: 'Question to run through the AI pipeline (no WhatsApp send)', maxLength: 4000 })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(4000)
  question!: string;

  @ApiPropertyOptional({ description: 'Prior conversation turns', type: [AiTestHistoryItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(AI_HISTORY_MAX)
  @ValidateNested({ each: true })
  @Type(() => AiTestHistoryItemDto)
  history?: AiTestHistoryItemDto[];
}

export class AiTestResponseDto {
  @ApiProperty()
  answer!: string;

  @ApiProperty({ type: [KnowledgeChunkDto] })
  chunks!: KnowledgeChunkDto[];

  @ApiProperty({ enum: ['none', 'no_knowledge', 'provider_error', 'timeout', 'disabled'] })
  fallbackReason!: string;
}

export class AiUsageLogDto {
  @ApiProperty()
  id!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  sessionId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  chatId!: string | null;

  @ApiProperty()
  latencyMs!: number;

  @ApiPropertyOptional({ type: Number, nullable: true })
  promptTokens!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  completionTokens!: number | null;

  @ApiProperty()
  retrievedCount!: number;

  @ApiProperty({ enum: ['none', 'no_knowledge', 'provider_error', 'timeout', 'disabled'] })
  fallbackReason!: string;

  @ApiProperty()
  isTest!: boolean;

  @ApiProperty()
  createdAt!: Date;

  static fromEntity(log: AiUsageLog): AiUsageLogDto {
    return {
      id: log.id,
      sessionId: log.sessionId,
      chatId: log.chatId,
      latencyMs: log.latencyMs,
      promptTokens: log.promptTokens,
      completionTokens: log.completionTokens,
      retrievedCount: log.retrievedCount,
      fallbackReason: log.fallbackReason,
      isTest: log.isTest,
      createdAt: log.createdAt,
    };
  }
}

export class AiUsageLogListDto {
  @ApiProperty({ type: [AiUsageLogDto] })
  data!: AiUsageLogDto[];

  @ApiProperty()
  total!: number;
}
