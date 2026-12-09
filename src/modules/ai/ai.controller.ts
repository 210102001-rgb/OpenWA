import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../common/dto/api-error-response.dto';
import { CurrentApiKey, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { actorFromApiKey } from '../auth/actor-context';
import { AI_PRESETS, AiService } from './ai.service';
import { AiReplyService } from './ai-reply.service';
import {
  AiConfigResponseDto,
  AiPresetDto,
  AiTestDto,
  AiTestResponseDto,
  AiUsageLogDto,
  AiUsageLogListDto,
  CreateKnowledgeEntryDto,
  KnowledgeEntryResponseDto,
  SearchKnowledgeDto,
  SearchKnowledgeResponseDto,
  UpdateKnowledgeEntryDto,
  UpsertAiConfigDto,
} from './dto/ai.dto';

function parsePageInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isNaN(value) ? fallback : value;
}

const EXCERPT_MAX_CHARS = 500;

const UNAUTHORIZED = 'Missing or invalid API key (also revoked or expired keys, and keys used from a disallowed IP).';
const FORBIDDEN_ROLE = 'The API key does not have the operator role required by this endpoint.';
const ENTRY_NOT_FOUND =
  'No such knowledge entry visible to the caller (unknown id or another owner’s entry — the same 404).';
const INVALID_ENTRY = 'DTO validation failed (title and content must be non-blank and within their length limits).';

@ApiTags('ai')
@Controller('ai')
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly aiReplyService: AiReplyService,
  ) {}

  @Get('config')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get the caller’s AI provider config (key never returned; apiKeySet + last4 only)',
    description:
      'Returns the AI provider configuration owned by the calling key’s owner. The provider API key ' +
      'is write-only: responses carry only apiKeySet and the key’s last four characters. Before the ' +
      'first save the view reports configured=false with the built-in defaults (historyWindow 10, ' +
      'timeoutMs 30000, minScore 0.2, topK 4, enabled false).',
  })
  @ApiResponse({
    status: 200,
    description: 'Config view (configured=false until first save).',
    type: AiConfigResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async getConfig(@CurrentApiKey() apiKey: ApiKey): Promise<AiConfigResponseDto> {
    return AiConfigResponseDto.fromEntity(await this.aiService.getConfig(actorFromApiKey(apiKey)));
  }

  @Put('config')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Create or update the caller’s AI provider config (partial upsert)',
    description:
      'Creates the owner’s AI provider config on first save and partially updates it afterwards: ' +
      'omitted fields keep their stored values, and null clears the nullable ones (apiKey, temperature, ' +
      'maxTokens, systemPrompt, forwardRotatorId). baseUrl and model are required by the first save ' +
      'that leaves a complete config, and forwardOnFallback "rotator" requires a forwardRotatorId ' +
      'naming a rotator pool owned by the caller. The baseUrl must be http(s) and passes the SSRF ' +
      'guard (private/loopback targets are refused unless allow-listed); it is stored without a ' +
      'trailing slash. The saved config drives the AI reply pipeline while a session’s responseSource ' +
      'is "ai" and enabled is true.',
  })
  @ApiBody({
    type: UpsertAiConfigDto,
    examples: {
      firstSave: {
        summary: 'First save from the OmniRoute preset (replace the placeholder key with the owner’s own)',
        value: {
          baseUrl: 'https://omniroute.124-156-206-95.sslip.io/v1',
          model: 'hermes-best',
          apiKey: 'sk-...',
          temperature: 0.7,
          fallbackText: 'Maaf, saya belum bisa menjawab itu. Admin akan membantu.',
          forwardOnFallback: 'none',
          enabled: true,
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Saved config view (the key itself is never returned).',
    type: AiConfigResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid config: DTO validation failed, baseUrl is not a valid http(s) URL or is SSRF-blocked, ' +
      'baseUrl/model still missing after the merge, forwardOnFallback is "rotator" without a ' +
      'forwardRotatorId, or the rotator pool does not belong to the caller.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async upsertConfig(@CurrentApiKey() apiKey: ApiKey, @Body() dto: UpsertAiConfigDto): Promise<AiConfigResponseDto> {
    return AiConfigResponseDto.fromEntity(await this.aiService.upsertConfig(actorFromApiKey(apiKey), dto));
  }

  @Get('presets')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Provider presets (baseUrl + model only; the key is always the owner’s)',
    description:
      'Lists the provider presets the dashboard offers as one-click starting points for PUT /ai/config. ' +
      'A preset carries only a baseUrl and model — no API key ships with it; the owner always supplies ' +
      'their own key.',
  })
  @ApiResponse({ status: 200, description: 'Presets', type: [AiPresetDto] })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  presets(): AiPresetDto[] {
    return AI_PRESETS.map(preset => ({ ...preset }));
  }

  @Post('test')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Run one question through the AI pipeline without sending WhatsApp',
    description:
      'Runs the same pipeline an inbound WhatsApp message would hit while responseSource is "ai" — ' +
      'retrieve knowledge chunks for the question, ask the configured provider to answer from those ' +
      'excerpts only — but sends nothing and forwards nothing. Provider and knowledge failures do not ' +
      'fail the request: the response carries the fallback text with fallbackReason saying why ' +
      '("disabled" when no usable config/key exists, "no_knowledge" when the best chunk scores below ' +
      'minScore, "timeout"/"provider_error" on provider failure, "none" on a real answer). Chunk ' +
      'excerpts are truncated to 500 characters. Every test run is usage-logged with isTest=true.',
  })
  @ApiBody({
    type: AiTestDto,
    examples: {
      priceQuestion: {
        summary: 'Ask about opening hours with one prior turn of history',
        value: {
          question: 'Jam berapa toko buka?',
          history: [
            { role: 'user', content: 'Halo, saya mau tanya-tanya dulu.' },
            { role: 'assistant', content: 'Halo! Silakan, mau tanya apa?' },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Answer, retrieved chunks, and fallback reason. The run is usage-logged with isTest=true.',
    type: AiTestResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'DTO validation failed (question must be non-blank, at most 4000 chars; history at most 50 turns).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async test(@CurrentApiKey() apiKey: ApiKey, @Body() dto: AiTestDto): Promise<AiTestResponseDto> {
    const actor = actorFromApiKey(apiKey);
    const result = await this.aiReplyService.testAnswer(actor.ownerId, dto.question, dto.history ?? []);
    return {
      answer: result.answer,
      chunks: result.chunks.map(chunk => ({
        entryId: chunk.entryId,
        title: chunk.title,
        score: chunk.score,
        excerpt: chunk.text.slice(0, EXCERPT_MAX_CHARS),
      })),
      fallbackReason: result.fallbackReason,
    };
  }

  @Get('knowledge')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List the caller’s knowledge entries, newest first',
    description:
      'Lists every knowledge entry owned by the caller (admins see every owner’s), newest first. ' +
      'Entries are the raw text the AI pipeline chunks and ranks at retrieval time; the full content ' +
      'is included in each row.',
  })
  @ApiResponse({ status: 200, description: 'Entries, newest first.', type: [KnowledgeEntryResponseDto] })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async listKnowledge(@CurrentApiKey() apiKey: ApiKey): Promise<KnowledgeEntryResponseDto[]> {
    const entries = await this.aiService.listKnowledge(actorFromApiKey(apiKey));
    return entries.map(entry => KnowledgeEntryResponseDto.fromEntity(entry));
  }

  @Post('knowledge')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Add a knowledge entry',
    description:
      'Adds one knowledge entry to the caller’s knowledge base. The content is stored as-is (the ' +
      'title is trimmed) and chunked at retrieval time, so one entry may hold a whole FAQ or price ' +
      'list. Each owner may carry at most 500 entries.',
  })
  @ApiBody({
    type: CreateKnowledgeEntryDto,
    examples: {
      openingHours: {
        summary: 'A short FAQ entry',
        value: {
          title: 'Jam operasional',
          content: 'Toko buka Senin–Sabtu pukul 08.00–21.00 WIB. Minggu dan hari libur tutup.',
          tags: ['faq', 'jam-buka'],
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Entry created.', type: KnowledgeEntryResponseDto })
  @ApiResponse({
    status: 400,
    description: 'DTO validation failed, or the owner’s 500-entry knowledge limit is reached.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async createKnowledge(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreateKnowledgeEntryDto,
  ): Promise<KnowledgeEntryResponseDto> {
    return KnowledgeEntryResponseDto.fromEntity(await this.aiService.createKnowledge(actorFromApiKey(apiKey), dto));
  }

  @Post('knowledge/import')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Import raw knowledge text (e.g. pasted .txt/.md content) as an entry',
    description:
      'Stores raw text — typically the pasted contents of a .txt or .md file — as a single knowledge ' +
      'entry under the given title. This is the same write as POST /ai/knowledge (same body, same ' +
      '500-entry per-owner limit); chunking happens later, at retrieval time, so no splitting or ' +
      'formatting is needed on import.',
  })
  @ApiBody({
    type: CreateKnowledgeEntryDto,
    examples: {
      pastedFile: {
        summary: 'Pasted markdown file contents as one entry',
        value: {
          title: 'Katalog produk (impor)',
          content: '# Katalog\n\n- Produk A: Rp10.000\n- Produk B: Rp25.000',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Entry created.', type: KnowledgeEntryResponseDto })
  @ApiResponse({
    status: 400,
    description: 'DTO validation failed, or the owner’s 500-entry knowledge limit is reached.',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async importKnowledge(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreateKnowledgeEntryDto,
  ): Promise<KnowledgeEntryResponseDto> {
    return KnowledgeEntryResponseDto.fromEntity(await this.aiService.createKnowledge(actorFromApiKey(apiKey), dto));
  }

  @Post('knowledge/search')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Preview retrieval: ranked chunks for a query',
    description:
      'Previews what the AI pipeline would retrieve for a question: the caller’s entries are chunked ' +
      'and ranked, and the best chunks come back with their 0–1 scores and 500-character excerpts. ' +
      'No provider call is made and nothing is usage-logged. An empty chunk list (or a best score ' +
      'below the config’s minScore) is what makes a live answer fall back with "no_knowledge".',
  })
  @ApiBody({
    type: SearchKnowledgeDto,
    examples: {
      hoursQuery: {
        summary: 'Preview retrieval for an opening-hours question',
        value: { query: 'jam berapa toko buka', topK: 4 },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Ranked chunks with scores.', type: SearchKnowledgeResponseDto })
  @ApiResponse({
    status: 400,
    description: 'DTO validation failed (query must be non-blank, at most 2000 chars; topK 1–10).',
    type: ApiErrorResponseDto,
  })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async searchKnowledge(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: SearchKnowledgeDto,
  ): Promise<SearchKnowledgeResponseDto> {
    const chunks = await this.aiService.searchKnowledge(actorFromApiKey(apiKey), dto.query, dto.topK ?? 4);
    return {
      chunks: chunks.map(chunk => ({
        entryId: chunk.entryId,
        title: chunk.title,
        score: chunk.score,
        excerpt: chunk.text.slice(0, EXCERPT_MAX_CHARS),
      })),
    };
  }

  @Get('knowledge/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Get one knowledge entry',
    description: 'Returns one knowledge entry with its full stored content and tags.',
  })
  @ApiParam({ name: 'id', description: 'Knowledge entry ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 200, description: 'The entry.', type: KnowledgeEntryResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: ENTRY_NOT_FOUND, type: ApiErrorResponseDto })
  async findKnowledge(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<KnowledgeEntryResponseDto> {
    return KnowledgeEntryResponseDto.fromEntity(await this.aiService.findKnowledge(actorFromApiKey(apiKey), id));
  }

  @Patch('knowledge/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'Update a knowledge entry',
    description:
      'Partially updates a knowledge entry: omitted fields keep their stored values, and the title ' +
      'and tags are trimmed on save. The new content takes effect on the next retrieval — chunks are ' +
      'built from the stored text at query time, so there is no re-indexing step.',
  })
  @ApiParam({ name: 'id', description: 'Knowledge entry ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiBody({
    type: UpdateKnowledgeEntryDto,
    examples: {
      retitle: {
        summary: 'Replace the content only',
        value: { content: 'Toko buka setiap hari pukul 07.00–22.00 WIB, termasuk hari libur.' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated entry.', type: KnowledgeEntryResponseDto })
  @ApiResponse({ status: 400, description: INVALID_ENTRY, type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: ENTRY_NOT_FOUND, type: ApiErrorResponseDto })
  async updateKnowledge(
    @CurrentApiKey() apiKey: ApiKey,
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeEntryDto,
  ): Promise<KnowledgeEntryResponseDto> {
    return KnowledgeEntryResponseDto.fromEntity(await this.aiService.updateKnowledge(actorFromApiKey(apiKey), id, dto));
  }

  @Delete('knowledge/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a knowledge entry',
    description:
      'Deletes the entry from the caller’s knowledge base. Its chunks stop being retrieved ' +
      'immediately; past usage logs keep their retrieved counts but no entry content.',
  })
  @ApiParam({ name: 'id', description: 'Knowledge entry ID (UUID)', example: '3f8a2c1e-9b4d-4e7a-8c1f-2d5e6a7b8c9d' })
  @ApiResponse({ status: 204, description: 'Entry deleted.' })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: ENTRY_NOT_FOUND, type: ApiErrorResponseDto })
  async removeKnowledge(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.aiService.removeKnowledge(actorFromApiKey(apiKey), id);
  }

  @Get('logs')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: 'List AI usage logs for the caller, newest first',
    description:
      'Lists the caller’s AI usage logs (admins see every owner’s), newest first. One row is written ' +
      'per pipeline run — live answers and test runs alike (isTest marks the test ones) — with ' +
      'latency, token counts when the provider reported them, how many chunks were retrieved, and ' +
      'the fallback reason. Non-numeric limit/offset values fall back to the defaults instead of ' +
      'erroring; limit is clamped to 1–200 and offset to 0 or more.',
  })
  @ApiQuery({ name: 'limit', required: false, description: 'Page size 1–200 (default 50)', example: 50 })
  @ApiQuery({ name: 'offset', required: false, description: 'Rows to skip (default 0)', example: 0 })
  @ApiResponse({ status: 200, description: 'Logs page with the total row count.', type: AiUsageLogListDto })
  @ApiResponse({ status: 401, description: UNAUTHORIZED, type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: FORBIDDEN_ROLE, type: ApiErrorResponseDto })
  async listLogs(
    @CurrentApiKey() apiKey: ApiKey,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<AiUsageLogListDto> {
    const { data, total } = await this.aiService.listLogs(
      actorFromApiKey(apiKey),
      parsePageInt(limit, 50),
      parsePageInt(offset, 0),
    );
    return { data: data.map(log => AiUsageLogDto.fromEntity(log)), total };
  }
}
