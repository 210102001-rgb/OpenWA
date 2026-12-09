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
    example: 'sk-...',
    writeOnly: true,
    nullable: true,
    maxLength: 512,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(512)
  apiKey?: string | null;

  @ApiPropertyOptional({
    description: 'Sampling temperature 0–2 (null lets the provider default apply)',
    example: 0.7,
    minimum: 0,
    maximum: 2,
    nullable: true,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsNumber()
  @Min(0)
  @Max(2)
  temperature?: number | null;

  @ApiPropertyOptional({
    description: 'Completion token cap (null lets the provider default apply)',
    example: 1024,
    minimum: 1,
    maximum: 32768,
    nullable: true,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(32768)
  maxTokens?: number | null;

  @ApiPropertyOptional({
    description: 'Extra owner instruction prepended to the built-in knowledge-only system prompt',
    example: 'Selalu sapa pelanggan dengan nama tokonya, "Toko Berkah".',
    maxLength: 4000,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  systemPrompt?: string | null;

  @ApiPropertyOptional({
    description: 'Reply sent when the AI cannot answer (no usable config, thin knowledge, or a provider failure)',
    example: 'Maaf, saya belum bisa menjawab itu. Admin akan membantu.',
    maxLength: MESSAGE_TEXT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(MESSAGE_TEXT_MAX_LENGTH)
  fallbackText?: string;

  @ApiPropertyOptional({
    description:
      'Where a fallback summary (the unanswered question) is forwarded on live runs: nowhere, the ' +
      'session owner phone from device settings, or one pick from forwardRotatorId. Test runs never forward.',
    enum: ['none', 'owner', 'rotator'],
    default: 'none',
    example: 'owner',
  })
  @IsOptional()
  @IsIn(['none', 'owner', 'rotator'])
  forwardOnFallback?: 'none' | 'owner' | 'rotator';

  @ApiPropertyOptional({
    description: 'Rotator pool for forwardOnFallback=rotator (must belong to the caller); send null to clear',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  forwardRotatorId?: string | null;

  @ApiPropertyOptional({
    description: 'Recent chat messages sent as history on live runs (0 sends none)',
    example: 10,
    default: 10,
    minimum: 0,
    maximum: 50,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(0)
  @Max(AI_HISTORY_MAX)
  historyWindow?: number;

  @ApiPropertyOptional({
    description: 'Provider call deadline in ms (a call exceeding it falls back with reason "timeout")',
    example: 30000,
    default: 30000,
    minimum: 1000,
    maximum: 120000,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1000)
  @Max(120000)
  timeoutMs?: number;

  @ApiPropertyOptional({
    description:
      'Minimum retrieval score (0–1) for the best knowledge chunk; below it the pipeline answers ' +
      'with fallbackText and reason "no_knowledge" instead of calling the provider',
    example: 0.2,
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

  @ApiPropertyOptional({
    description: 'Knowledge chunks handed to the provider as excerpts',
    example: 4,
    default: 4,
    minimum: 1,
    maximum: 10,
  })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(10)
  topK?: number;

  @ApiPropertyOptional({
    description:
      'Whether the AI pipeline answers at all (false answers every run with fallbackText, reason "disabled")',
    example: true,
    default: true,
  })
  @IsOptional()
  @ToStrictBoolean()
  @IsBoolean()
  enabled?: boolean;
}

export class AiConfigResponseDto {
  @ApiProperty({ description: 'False until the owner saves a provider config', example: true })
  configured!: boolean;

  @ApiPropertyOptional({
    description: 'Stored OpenAI-compatible base URL (trailing slash stripped); null until first save',
    type: String,
    nullable: true,
    example: 'https://omniroute.124-156-206-95.sslip.io/v1',
  })
  baseUrl!: string | null;

  @ApiPropertyOptional({
    description: 'Stored model name; null until first save',
    type: String,
    nullable: true,
    example: 'hermes-best',
  })
  model!: string | null;

  @ApiProperty({
    description: 'Whether a provider key is stored (the key itself is never returned)',
    example: true,
  })
  apiKeySet!: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Last 4 characters of the stored key (null when no key is stored)',
    example: 'a1b2',
  })
  apiKeyLast4!: string | null;

  @ApiPropertyOptional({
    description: 'Stored sampling temperature; null lets the provider default apply',
    type: Number,
    nullable: true,
    example: 0.7,
  })
  temperature!: number | null;

  @ApiPropertyOptional({
    description: 'Stored completion token cap; null lets the provider default apply',
    type: Number,
    nullable: true,
    example: 1024,
  })
  maxTokens!: number | null;

  @ApiPropertyOptional({
    description: 'Extra owner instruction prepended to the built-in system prompt',
    type: String,
    nullable: true,
    example: 'Selalu sapa pelanggan dengan nama tokonya, "Toko Berkah".',
  })
  systemPrompt!: string | null;

  @ApiProperty({
    description: 'Reply sent when the AI cannot answer (empty string in the not-configured view)',
    example: 'Maaf, saya belum bisa menjawab itu. Admin akan membantu.',
  })
  fallbackText!: string;

  @ApiProperty({
    description: 'Where a fallback summary is forwarded on live runs',
    enum: ['none', 'owner', 'rotator'],
    example: 'none',
  })
  forwardOnFallback!: string;

  @ApiPropertyOptional({
    description: 'Rotator pool drawn for fallback forwards when forwardOnFallback is "rotator"',
    type: String,
    nullable: true,
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  forwardRotatorId!: string | null;

  @ApiProperty({ description: 'Recent chat messages sent as history on live runs', example: 10 })
  historyWindow!: number;

  @ApiProperty({ description: 'Provider call deadline in ms', example: 30000 })
  timeoutMs!: number;

  @ApiProperty({ description: 'Minimum retrieval score (0–1) for the best knowledge chunk', example: 0.2 })
  minScore!: number;

  @ApiProperty({ description: 'Knowledge chunks handed to the provider as excerpts', example: 4 })
  topK!: number;

  @ApiProperty({ description: 'Whether the AI pipeline answers (false in the not-configured view)', example: true })
  enabled!: boolean;

  @ApiPropertyOptional({
    description: 'When the config was first saved (null until then)',
    type: Date,
    nullable: true,
    example: '2026-12-09T10:00:00.000Z',
  })
  createdAt!: Date | null;

  @ApiPropertyOptional({
    description: 'When the config was last saved (null until then)',
    type: Date,
    nullable: true,
    example: '2026-12-09T10:05:00.000Z',
  })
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
  @ApiProperty({ description: 'Preset identifier', example: 'omniroute' })
  id!: string;

  @ApiProperty({ description: 'Display label for the preset', example: 'OmniRoute (hermes-best)' })
  label!: string;

  @ApiProperty({
    description: 'Provider base URL the preset fills in',
    example: 'https://omniroute.124-156-206-95.sslip.io/v1',
  })
  baseUrl!: string;

  @ApiProperty({ description: 'Model name the preset fills in', example: 'hermes-best' })
  model!: string;
}

export class CreateKnowledgeEntryDto {
  @ApiProperty({
    description: 'Entry title (trimmed on save; named as the source in answers)',
    example: 'Jam operasional',
    maxLength: 200,
  })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(200)
  title!: string;

  @ApiProperty({
    description: 'Knowledge text, stored as-is and chunked at retrieval time (up to 200000 chars)',
    example: 'Toko buka Senin–Sabtu pukul 08.00–21.00 WIB. Minggu dan hari libur tutup.',
    maxLength: MAX_KNOWLEDGE_CONTENT_LENGTH,
  })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(MAX_KNOWLEDGE_CONTENT_LENGTH)
  content!: string;

  @ApiPropertyOptional({
    description: 'Free-form tags (at most 20, each trimmed; organizational only — retrieval ranks content, not tags)',
    type: [String],
    example: ['faq', 'jam-buka'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_KNOWLEDGE_TAGS)
  @IsString({ each: true })
  @Matches(NON_BLANK, { each: true })
  @MaxLength(50, { each: true })
  tags?: string[];
}

export class UpdateKnowledgeEntryDto {
  @ApiPropertyOptional({ description: 'Entry title (trimmed on save)', example: 'Jam operasional', maxLength: 200 })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({
    description: 'Knowledge text (replaces the stored content; takes effect on the next retrieval)',
    example: 'Toko buka setiap hari pukul 07.00–22.00 WIB, termasuk hari libur.',
    maxLength: MAX_KNOWLEDGE_CONTENT_LENGTH,
  })
  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(MAX_KNOWLEDGE_CONTENT_LENGTH)
  content?: string;

  @ApiPropertyOptional({
    description: 'Free-form tags (at most 20, each trimmed; organizational only — retrieval ranks content, not tags)',
    type: [String],
    example: ['faq', 'jam-buka'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_KNOWLEDGE_TAGS)
  @IsString({ each: true })
  @Matches(NON_BLANK, { each: true })
  @MaxLength(50, { each: true })
  tags?: string[];
}

export class KnowledgeEntryResponseDto {
  @ApiProperty({ description: 'Knowledge entry ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  id!: string;

  @ApiProperty({ description: 'Entry title', example: 'Jam operasional' })
  title!: string;

  @ApiProperty({
    description: 'Full stored knowledge text',
    example: 'Toko buka Senin–Sabtu pukul 08.00–21.00 WIB. Minggu dan hari libur tutup.',
  })
  content!: string;

  @ApiProperty({ description: 'Free-form tags stored with the entry', type: [String], example: ['faq', 'jam-buka'] })
  tags!: string[];

  @ApiProperty({ description: 'When the entry was created (ISO 8601)', example: '2026-12-09T10:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ description: 'When the entry was last updated (ISO 8601)', example: '2026-12-09T10:05:00.000Z' })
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
  @ApiProperty({
    description: 'Question or keywords to retrieve against',
    example: 'jam berapa toko buka',
    maxLength: 2000,
  })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(2000)
  query!: string;

  @ApiPropertyOptional({ description: 'Chunks to return', example: 4, default: 4, minimum: 1, maximum: 10 })
  @IsOptional()
  @ToStrictNumber()
  @IsInt()
  @Min(1)
  @Max(10)
  topK?: number;
}

export class KnowledgeChunkDto {
  @ApiProperty({
    description: 'Knowledge entry the chunk came from (UUID)',
    example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d',
  })
  entryId!: string;

  @ApiProperty({ description: 'Title of the source entry', example: 'Jam operasional' })
  title!: string;

  @ApiProperty({ description: 'Retrieval score 0–1 (higher is a closer match)', example: 0.82 })
  score!: number;

  @ApiProperty({
    description: 'Chunk text, truncated to 500 characters for display',
    example: 'Toko buka Senin–Sabtu pukul 08.00–21.00 WIB.',
  })
  excerpt!: string;
}

export class SearchKnowledgeResponseDto {
  @ApiProperty({
    description: 'Ranked chunks, best match first (empty when nothing matches)',
    type: [KnowledgeChunkDto],
  })
  chunks!: KnowledgeChunkDto[];
}

export class AiTestHistoryItemDto {
  @ApiProperty({ description: 'Who spoke this history turn', enum: ['user', 'assistant'], example: 'user' })
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @ApiProperty({ description: 'Turn text', example: 'Halo, saya mau tanya-tanya dulu.', maxLength: 4000 })
  @IsString()
  @MaxLength(4000)
  content!: string;
}

export class AiTestDto {
  @ApiProperty({
    description: 'Question to run through the AI pipeline (no WhatsApp send, no fallback forward)',
    example: 'Jam berapa toko buka?',
    maxLength: 4000,
  })
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(4000)
  question!: string;

  @ApiPropertyOptional({
    description: 'Prior conversation turns sent as history (at most 50; live runs read the chat log instead)',
    type: [AiTestHistoryItemDto],
    example: [{ role: 'user', content: 'Halo, saya mau tanya-tanya dulu.' }],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(AI_HISTORY_MAX)
  @ValidateNested({ each: true })
  @Type(() => AiTestHistoryItemDto)
  history?: AiTestHistoryItemDto[];
}

export class AiTestResponseDto {
  @ApiProperty({
    description: 'The text that would be sent: the provider answer, or fallbackText when fallbackReason is not "none"',
    example: 'Menurut info di Jam operasional, toko buka Senin–Sabtu pukul 08.00–21.00 WIB.',
  })
  answer!: string;

  @ApiProperty({
    description: 'Chunks retrieved for the question (also returned on fallback)',
    type: [KnowledgeChunkDto],
  })
  chunks!: KnowledgeChunkDto[];

  @ApiProperty({
    description:
      'Why the answer fell back: none (real provider answer), no_knowledge (best chunk below ' +
      'minScore), provider_error, timeout, or disabled (no config, disabled, or no key stored)',
    enum: ['none', 'no_knowledge', 'provider_error', 'timeout', 'disabled'],
    example: 'none',
  })
  fallbackReason!: string;
}

export class AiUsageLogDto {
  @ApiProperty({ description: 'Usage log ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  id!: string;

  @ApiPropertyOptional({
    description: 'Session the run belonged to (null for test runs)',
    type: String,
    nullable: true,
    example: 'my-bot',
  })
  sessionId!: string | null;

  @ApiPropertyOptional({
    description: 'Chat the run answered (null for test runs)',
    type: String,
    nullable: true,
    example: '6281234567890@c.us',
  })
  chatId!: string | null;

  @ApiProperty({ description: 'Wall-clock duration of the pipeline run in ms', example: 1840 })
  latencyMs!: number;

  @ApiPropertyOptional({
    description: 'Prompt tokens the provider reported (null on fallback or when unreported)',
    type: Number,
    nullable: true,
    example: 512,
  })
  promptTokens!: number | null;

  @ApiPropertyOptional({
    description: 'Completion tokens the provider reported (null on fallback or when unreported)',
    type: Number,
    nullable: true,
    example: 96,
  })
  completionTokens!: number | null;

  @ApiProperty({ description: 'Knowledge chunks retrieved for the run', example: 4 })
  retrievedCount!: number;

  @ApiProperty({
    description: 'Why the run fell back ("none" for a real provider answer)',
    enum: ['none', 'no_knowledge', 'provider_error', 'timeout', 'disabled'],
    example: 'none',
  })
  fallbackReason!: string;

  @ApiProperty({ description: 'True for runs from POST /ai/test and flow simulations', example: true })
  isTest!: boolean;

  @ApiProperty({ description: 'When the run happened (ISO 8601)', example: '2026-12-09T10:00:00.000Z' })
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
  @ApiProperty({ description: 'Log rows of this page, newest first', type: [AiUsageLogDto] })
  data!: AiUsageLogDto[];

  @ApiProperty({ description: 'Total log rows visible to the caller (for paging)', example: 137 })
  total!: number;
}
