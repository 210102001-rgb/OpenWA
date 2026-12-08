import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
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

@ApiTags('ai')
@Controller('ai')
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly aiReplyService: AiReplyService,
  ) {}

  @Get('config')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Get the caller’s AI provider config (key never returned; apiKeySet + last4 only)' })
  @ApiResponse({
    status: 200,
    description: 'Config view (configured=false until first save).',
    type: AiConfigResponseDto,
  })
  async getConfig(@CurrentApiKey() apiKey: ApiKey): Promise<AiConfigResponseDto> {
    return AiConfigResponseDto.fromEntity(await this.aiService.getConfig(actorFromApiKey(apiKey)));
  }

  @Put('config')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Create or update the caller’s AI provider config (partial upsert)' })
  @ApiResponse({ status: 200, description: 'Saved config view.', type: AiConfigResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid baseUrl (incl. SSRF-blocked), model, or rotator reference.' })
  async upsertConfig(@CurrentApiKey() apiKey: ApiKey, @Body() dto: UpsertAiConfigDto): Promise<AiConfigResponseDto> {
    return AiConfigResponseDto.fromEntity(await this.aiService.upsertConfig(actorFromApiKey(apiKey), dto));
  }

  @Get('presets')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Provider presets (baseUrl + model only; the key is always the owner’s)' })
  @ApiResponse({ status: 200, description: 'Presets', type: [AiPresetDto] })
  presets(): AiPresetDto[] {
    return AI_PRESETS.map(preset => ({ ...preset }));
  }

  @Post('test')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Run one question through the AI pipeline without sending WhatsApp' })
  @ApiResponse({
    status: 201,
    description: 'Answer, retrieved chunks, and fallback reason. The run is usage-logged with isTest=true.',
    type: AiTestResponseDto,
  })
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
  @ApiOperation({ summary: 'List the caller’s knowledge entries, newest first' })
  @ApiResponse({ status: 200, description: 'Entries', type: [KnowledgeEntryResponseDto] })
  async listKnowledge(@CurrentApiKey() apiKey: ApiKey): Promise<KnowledgeEntryResponseDto[]> {
    const entries = await this.aiService.listKnowledge(actorFromApiKey(apiKey));
    return entries.map(entry => KnowledgeEntryResponseDto.fromEntity(entry));
  }

  @Post('knowledge')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Add a knowledge entry' })
  @ApiResponse({ status: 201, description: 'Entry created.', type: KnowledgeEntryResponseDto })
  async createKnowledge(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreateKnowledgeEntryDto,
  ): Promise<KnowledgeEntryResponseDto> {
    return KnowledgeEntryResponseDto.fromEntity(await this.aiService.createKnowledge(actorFromApiKey(apiKey), dto));
  }

  @Post('knowledge/import')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Import raw knowledge text (e.g. pasted .txt/.md content) as an entry' })
  @ApiResponse({ status: 201, description: 'Entry created.', type: KnowledgeEntryResponseDto })
  async importKnowledge(
    @CurrentApiKey() apiKey: ApiKey,
    @Body() dto: CreateKnowledgeEntryDto,
  ): Promise<KnowledgeEntryResponseDto> {
    return KnowledgeEntryResponseDto.fromEntity(await this.aiService.createKnowledge(actorFromApiKey(apiKey), dto));
  }

  @Post('knowledge/search')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Preview retrieval: ranked chunks for a query' })
  @ApiResponse({ status: 201, description: 'Ranked chunks with scores.', type: SearchKnowledgeResponseDto })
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
  @ApiOperation({ summary: 'Get one knowledge entry' })
  @ApiParam({ name: 'id', description: 'Entry ID' })
  @ApiResponse({ status: 200, description: 'The entry.', type: KnowledgeEntryResponseDto })
  @ApiResponse({ status: 404, description: 'No such entry visible to the caller.' })
  async findKnowledge(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<KnowledgeEntryResponseDto> {
    return KnowledgeEntryResponseDto.fromEntity(await this.aiService.findKnowledge(actorFromApiKey(apiKey), id));
  }

  @Patch('knowledge/:id')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'Update a knowledge entry' })
  @ApiParam({ name: 'id', description: 'Entry ID' })
  @ApiResponse({ status: 200, description: 'Updated entry.', type: KnowledgeEntryResponseDto })
  @ApiResponse({ status: 404, description: 'No such entry visible to the caller.' })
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
  @ApiOperation({ summary: 'Delete a knowledge entry' })
  @ApiParam({ name: 'id', description: 'Entry ID' })
  @ApiResponse({ status: 204, description: 'Entry deleted.' })
  @ApiResponse({ status: 404, description: 'No such entry visible to the caller.' })
  async removeKnowledge(@CurrentApiKey() apiKey: ApiKey, @Param('id') id: string): Promise<void> {
    await this.aiService.removeKnowledge(actorFromApiKey(apiKey), id);
  }

  @Get('logs')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({ summary: 'List AI usage logs for the caller, newest first' })
  @ApiQuery({ name: 'limit', required: false, description: 'Page size 1–200 (default 50)' })
  @ApiQuery({ name: 'offset', required: false, description: 'Rows to skip (default 0)' })
  @ApiResponse({ status: 200, description: 'Logs page', type: AiUsageLogListDto })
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
