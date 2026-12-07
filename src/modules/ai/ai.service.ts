import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { SSRF_BLOCKED_CLIENT_MESSAGE, SsrfBlockedError, assertSafeFetchUrl } from '../../common/security/ssrf-guard';
import { ActorContext } from '../auth/actor-context';
import { RotatorService } from '../rotator/rotator.service';
import { AI_DEFAULT_FALLBACK_TEXT, AiProviderConfig } from './entities/ai-provider-config.entity';
import { KnowledgeEntry } from './entities/knowledge-entry.entity';
import { AiUsageLog } from './entities/ai-usage-log.entity';
import { ScoredChunk, retrieveChunks } from './knowledge-retrieval';
import { CreateKnowledgeEntryDto, UpdateKnowledgeEntryDto, UpsertAiConfigDto } from './dto/ai.dto';

/** Most knowledge entries one owner may carry — bounds per-message retrieval cost. */
export const KNOWLEDGE_MAX_PER_OWNER = 500;

/** Provider presets the dashboard offers. No key ships with a preset — the owner fills it in. */
export const AI_PRESETS = [
  {
    id: 'omniroute',
    label: 'OmniRoute (hermes-best)',
    baseUrl: 'https://omniroute.124-156-206-95.sslip.io/v1',
    model: 'hermes-best',
  },
] as const;

/**
 * Owner-scoped AI configuration, knowledge base, and usage logs (the CRUD half of the
 * Fase 4 AI feature; AiReplyService runs the answering pipeline). The provider key is
 * write-only: it is accepted on upsert and never leaves through a response DTO.
 */
@Injectable()
export class AiService {
  private readonly logger = createLogger('AiService');

  constructor(
    @InjectRepository(AiProviderConfig, 'main')
    private readonly configRepository: Repository<AiProviderConfig>,
    @InjectRepository(KnowledgeEntry, 'main')
    private readonly knowledgeRepository: Repository<KnowledgeEntry>,
    @InjectRepository(AiUsageLog, 'main')
    private readonly logRepository: Repository<AiUsageLog>,
    private readonly rotatorService: RotatorService,
  ) {}

  private ownerScope(actor: ActorContext): { ownerId?: string } {
    return actor.isAdmin ? {} : { ownerId: actor.ownerId };
  }

  // ── Provider config ────────────────────────────────────────────────────────

  /** The caller's config, or null when never saved (the API renders a not-configured view). */
  async getConfig(actor: ActorContext): Promise<AiProviderConfig | null> {
    return this.configRepository.findOne({ where: this.ownerScope(actor) });
  }

  /** Internal lookup by owner id for the reply pipeline (no actor in the inbound path). */
  async getConfigForOwner(ownerId: string): Promise<AiProviderConfig | null> {
    return this.configRepository.findOne({ where: { ownerId } });
  }

  async upsertConfig(actor: ActorContext, dto: UpsertAiConfigDto): Promise<AiProviderConfig> {
    const existing = await this.getConfig(actor);
    const config =
      existing ??
      this.configRepository.create({
        ownerId: actor.ownerId,
        baseUrl: '',
        model: '',
        apiKey: null,
        temperature: null,
        maxTokens: null,
        systemPrompt: null,
        fallbackText: AI_DEFAULT_FALLBACK_TEXT,
        forwardOnFallback: 'none',
        forwardRotatorId: null,
        historyWindow: 10,
        timeoutMs: 30000,
        minScore: 0.2,
        topK: 4,
        enabled: true,
      });

    if (dto.baseUrl !== undefined) config.baseUrl = await this.validateBaseUrl(dto.baseUrl);
    if (dto.model !== undefined) config.model = dto.model.trim();
    if (dto.apiKey !== undefined) config.apiKey = dto.apiKey === null ? null : dto.apiKey.trim();
    if (dto.temperature !== undefined) config.temperature = dto.temperature;
    if (dto.maxTokens !== undefined) config.maxTokens = dto.maxTokens;
    if (dto.systemPrompt !== undefined) config.systemPrompt = dto.systemPrompt?.trim() || null;
    if (dto.fallbackText !== undefined) config.fallbackText = dto.fallbackText;
    if (dto.forwardOnFallback !== undefined) config.forwardOnFallback = dto.forwardOnFallback;
    if (dto.forwardRotatorId !== undefined) {
      config.forwardRotatorId =
        dto.forwardRotatorId === null ? null : await this.validateRotator(actor, dto.forwardRotatorId);
    }
    if (dto.historyWindow !== undefined) config.historyWindow = dto.historyWindow;
    if (dto.timeoutMs !== undefined) config.timeoutMs = dto.timeoutMs;
    if (dto.minScore !== undefined) config.minScore = dto.minScore;
    if (dto.topK !== undefined) config.topK = dto.topK;
    if (dto.enabled !== undefined) config.enabled = dto.enabled;

    if (!config.baseUrl) throw new BadRequestException('baseUrl is required');
    if (!config.model) throw new BadRequestException('model is required');
    if (config.forwardOnFallback === 'rotator' && !config.forwardRotatorId) {
      throw new BadRequestException('forwardRotatorId is required when forwardOnFallback is "rotator"');
    }

    const saved = await this.configRepository.save(config);
    this.logger.log('AI provider config saved', { ownerId: actor.ownerId, model: saved.model });
    return saved;
  }

  /**
   * Shape + SSRF validation for the provider base URL. Same guard the submission webhook
   * delivery rides: private/loopback targets are refused unless SSRF_ALLOWED_HOSTS (or
   * the WEBHOOK_SSRF_PROTECT opt-out at call time) allows them. The call path re-checks
   * through the pinned safe-fetch, so a DNS change after save cannot smuggle a target in.
   */
  private async validateBaseUrl(raw: string): Promise<string> {
    let url: URL;
    try {
      url = new URL(raw.trim());
    } catch {
      throw new BadRequestException(`Invalid baseUrl '${raw}'`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new BadRequestException('baseUrl must use http or https');
    }
    const normalized = url.toString().replace(/\/+$/, '');
    try {
      await assertSafeFetchUrl(normalized);
    } catch (error) {
      if (error instanceof SsrfBlockedError) {
        this.logger.warn(`SSRF guard refused an AI baseUrl: ${error.message}`);
        throw new BadRequestException(SSRF_BLOCKED_CLIENT_MESSAGE);
      }
      throw error;
    }
    return normalized;
  }

  private async validateRotator(actor: ActorContext, rotatorId: string): Promise<string> {
    try {
      await this.rotatorService.findOne(actor, rotatorId);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new BadRequestException(`forwardRotatorId '${rotatorId}' not found for this owner`);
      }
      throw error;
    }
    return rotatorId;
  }

  // ── Knowledge ──────────────────────────────────────────────────────────────

  async listKnowledge(actor: ActorContext): Promise<KnowledgeEntry[]> {
    return this.knowledgeRepository.find({ where: this.ownerScope(actor), order: { createdAt: 'DESC', id: 'DESC' } });
  }

  async createKnowledge(actor: ActorContext, dto: CreateKnowledgeEntryDto): Promise<KnowledgeEntry> {
    const count = await this.knowledgeRepository.count({ where: { ownerId: actor.ownerId } });
    if (count >= KNOWLEDGE_MAX_PER_OWNER) {
      throw new BadRequestException(
        `Knowledge entry limit reached (${count}/${KNOWLEDGE_MAX_PER_OWNER}); delete one before adding another`,
      );
    }
    return this.knowledgeRepository.save(
      this.knowledgeRepository.create({
        ownerId: actor.ownerId,
        title: dto.title.trim(),
        content: dto.content,
        tags: (dto.tags ?? []).map(tag => tag.trim()),
      }),
    );
  }

  private async visibleEntry(actor: ActorContext, id: string): Promise<KnowledgeEntry> {
    const entry = await this.knowledgeRepository.findOne({ where: { id, ...this.ownerScope(actor) } });
    if (!entry) throw new NotFoundException(`Knowledge entry ${id} not found`);
    return entry;
  }

  async findKnowledge(actor: ActorContext, id: string): Promise<KnowledgeEntry> {
    return this.visibleEntry(actor, id);
  }

  async updateKnowledge(actor: ActorContext, id: string, dto: UpdateKnowledgeEntryDto): Promise<KnowledgeEntry> {
    const entry = await this.visibleEntry(actor, id);
    if (dto.title !== undefined) entry.title = dto.title.trim();
    if (dto.content !== undefined) entry.content = dto.content;
    if (dto.tags !== undefined) entry.tags = dto.tags.map(tag => tag.trim());
    return this.knowledgeRepository.save(entry);
  }

  async removeKnowledge(actor: ActorContext, id: string): Promise<void> {
    const entry = await this.visibleEntry(actor, id);
    await this.knowledgeRepository.remove(entry);
  }

  /** Ranked chunks for a query over the caller's knowledge (dashboard preview + pipeline). */
  async searchKnowledge(actor: ActorContext, query: string, topK = 4): Promise<ScoredChunk[]> {
    return this.retrieveForOwner(actor.ownerId, query, topK);
  }

  /** Pipeline retrieval by owner id (no actor in the inbound path). */
  async retrieveForOwner(ownerId: string, query: string, topK: number): Promise<ScoredChunk[]> {
    const entries = await this.knowledgeRepository.find({ where: { ownerId } });
    return retrieveChunks(query, entries, topK);
  }

  // ── Usage logs ─────────────────────────────────────────────────────────────

  async recordLog(log: Partial<AiUsageLog> & { ownerId: string }): Promise<void> {
    try {
      await this.logRepository.save(this.logRepository.create(log));
    } catch (error) {
      // A failed log write must never break the reply that produced it.
      this.logger.warn('AI usage log write failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async listLogs(actor: ActorContext, limit = 50, offset = 0): Promise<{ data: AiUsageLog[]; total: number }> {
    const take = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
    const skip = Math.max(Math.trunc(offset) || 0, 0);
    const [data, total] = await this.logRepository.findAndCount({
      where: this.ownerScope(actor),
      order: { createdAt: 'DESC', id: 'DESC' },
      take,
      skip,
    });
    return { data, total };
  }
}
