import { Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import type { MessageService } from '../message/message.service';
import { Message, MessageDirection } from '../message/entities/message.entity';
import { User } from '../auth/entities/user.entity';
import { ApiKey } from '../auth/entities/api-key.entity';
import { RotatorService } from '../rotator/rotator.service';
import { DeviceSettingsService } from '../device-settings/device-settings.service';
import { AiService } from './ai.service';
import { AiProviderClient, AiProviderError, ChatMessage } from './ai-provider.client';
import { AI_DEFAULT_FALLBACK_TEXT, AiProviderConfig } from './entities/ai-provider-config.entity';
import { AiFallbackReason } from './entities/ai-usage-log.entity';
import { ScoredChunk } from './knowledge-retrieval';

export interface AiAnswer {
  answer: string;
  chunks: ScoredChunk[];
  fallbackReason: AiFallbackReason;
}

export interface AiChatInput {
  ownerId: string;
  sessionId?: string;
  chatId?: string;
  question: string;
  senderName?: string | null;
  senderPhone?: string | null;
  /** Explicit history (test endpoint / flow); absent = read the chat's recent messages. */
  history?: ChatMessage[];
  /** Extra context block (flow variables) appended to the system prompt. */
  extraContext?: string;
  isTest?: boolean;
}

const KNOWLEDGE_SYSTEM_PROMPT = [
  'You are a customer-service assistant answering WhatsApp messages for a business.',
  'Answer ONLY from the knowledge excerpts provided below. Never invent prices, policies,',
  'schedules, or facts that are not in the excerpts. When you use an excerpt, mention its',
  'source title naturally in the answer (for example: "Menurut info di ...").',
  'Reply in the same language as the customer. Keep the answer short and helpful,',
  'formatted for WhatsApp (no markdown tables).',
  'If the excerpts do not contain the answer, say briefly that you do not have that',
  'information yet and that an admin will help.',
].join(' ');

/**
 * The Fase 4 AI answering pipeline: retrieve knowledge for the latest question, ask the
 * owner's OpenAI-compatible provider to answer from those excerpts only, and fall back
 * (fallbackText + optional forward to owner/rotator) when knowledge is thin or the
 * provider fails. Every invocation writes an AiUsageLog. The pipeline never throws into
 * the inbound path — failures degrade to the fallback answer.
 *
 * MessageService is resolved lazily via ModuleRef (the automation module's escape hatch):
 * MessageModule imports SessionModule, and SessionModule reaches this pipeline through
 * the projector, so a constructor dependency would close a module cycle.
 */
@Injectable()
export class AiReplyService {
  private readonly logger = createLogger('AiReplyService');

  private messageService?: MessageService;

  constructor(
    private readonly aiService: AiService,
    private readonly providerClient: AiProviderClient,
    @InjectRepository(Message, 'data')
    private readonly messageRepository: Repository<Message>,
    @InjectRepository(User, 'main')
    private readonly userRepository: Repository<User>,
    @InjectRepository(ApiKey, 'main')
    private readonly apiKeyRepository: Repository<ApiKey>,
    private readonly rotatorService: RotatorService,
    @Optional()
    private readonly deviceSettings?: DeviceSettingsService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  /**
   * Which owner a session's AI traffic belongs to. Sessions carry no owner column, so
   * ownership resolves through the allowlists: a dashboard user whose allowedSessions
   * contains the session (session creation grants it), else a standalone API key scoped
   * to it. Null = nobody owns the session for AI purposes; the pipeline stays silent.
   */
  async resolveSessionOwner(sessionId: string): Promise<string | null> {
    const users = await this.userRepository.find({ select: { id: true, allowedSessions: true } });
    const user = users.find(candidate => candidate.allowedSessions?.includes(sessionId));
    if (user) return user.id;
    const keys = await this.apiKeyRepository.find({
      where: { userId: IsNull() },
      select: { id: true, allowedSessions: true },
    });
    const key = keys.find(candidate => candidate.allowedSessions?.includes(sessionId));
    return key?.id ?? null;
  }

  /** Inbound entry point (responseSource='ai'): answer and send. Never throws. */
  async handleInbound(
    sessionId: string,
    input: { chatId: string; question: string; senderName: string | null; senderPhone: string | null },
  ): Promise<void> {
    try {
      const ownerId = await this.resolveSessionOwner(sessionId);
      if (!ownerId) {
        this.logger.warn('AI reply skipped: no owner resolves for session', { sessionId });
        return;
      }
      const result = await this.answer({ ownerId, sessionId, ...input });
      if (!result.answer) return;
      const messageService = this.resolveMessageService();
      if (!messageService) return;
      await messageService.sendText(sessionId, { chatId: input.chatId, text: result.answer });
    } catch (error) {
      this.logger.warn('AI inbound handling failed', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Run the pipeline for one question. Returns the text to send (provider answer or
   * fallbackText) — sending is the caller's job except for the fallback forward, which
   * needs the session context and happens here.
   */
  async answer(input: AiChatInput): Promise<AiAnswer> {
    const startedAt = Date.now();
    const config = await this.aiService.getConfigForOwner(input.ownerId);
    const fallbackText = config?.fallbackText || AI_DEFAULT_FALLBACK_TEXT;

    if (!config || !config.enabled || !config.apiKey) {
      await this.log(input, startedAt, { retrievedCount: 0, fallbackReason: 'disabled' });
      return { answer: fallbackText, chunks: [], fallbackReason: 'disabled' };
    }

    const chunks = await this.aiService.retrieveForOwner(input.ownerId, input.question, config.topK);
    const best = chunks[0];
    if (!best || best.score < config.minScore) {
      await this.log(input, startedAt, { retrievedCount: chunks.length, fallbackReason: 'no_knowledge' });
      await this.forwardFallback(config, input, 'no_knowledge');
      return { answer: fallbackText, chunks, fallbackReason: 'no_knowledge' };
    }

    const history = input.history ?? (await this.loadHistory(config, input));
    const messages = this.buildMessages(config, chunks, history, input);
    try {
      const result = await this.providerClient.chatCompletions(config, messages);
      await this.log(input, startedAt, {
        retrievedCount: chunks.length,
        fallbackReason: 'none',
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
      });
      return { answer: result.content, chunks, fallbackReason: 'none' };
    } catch (error) {
      const fallbackReason: AiFallbackReason =
        error instanceof AiProviderError && error.kind === 'timeout' ? 'timeout' : 'provider_error';
      this.logger.warn('AI provider call failed; falling back', {
        ownerId: input.ownerId,
        fallbackReason,
        error: error instanceof Error ? error.message : String(error),
      });
      await this.log(input, startedAt, { retrievedCount: chunks.length, fallbackReason });
      await this.forwardFallback(config, input, fallbackReason);
      return { answer: fallbackText, chunks, fallbackReason };
    }
  }

  /** Test-endpoint entry: same pipeline, explicit history, log flagged isTest. */
  async testAnswer(ownerId: string, question: string, history: ChatMessage[] = []): Promise<AiAnswer> {
    return this.answer({ ownerId, question, history, isTest: true });
  }

  private buildMessages(
    config: AiProviderConfig,
    chunks: ScoredChunk[],
    history: ChatMessage[],
    input: AiChatInput,
  ): ChatMessage[] {
    const excerpts = chunks.map((chunk, i) => `[${i + 1}] (${chunk.title})\n${chunk.text}`).join('\n\n');
    const systemParts = [KNOWLEDGE_SYSTEM_PROMPT];
    if (config.systemPrompt) systemParts.push(`Owner instruction: ${config.systemPrompt}`);
    systemParts.push(`Knowledge excerpts:\n\n${excerpts}`);
    if (input.extraContext) systemParts.push(`Conversation context:\n${input.extraContext}`);
    return [
      { role: 'system', content: systemParts.join('\n\n') },
      ...history,
      { role: 'user', content: input.question },
    ];
  }

  /**
   * Recent chat history from the persisted message log (the projector stores the inbound
   * message before automation runs, so a trailing user turn identical to the question is
   * the question itself and is dropped — buildMessages appends it explicitly).
   */
  private async loadHistory(config: AiProviderConfig, input: AiChatInput): Promise<ChatMessage[]> {
    if (!input.sessionId || !input.chatId || config.historyWindow === 0) return [];
    try {
      const rows = await this.messageRepository.find({
        where: { sessionId: input.sessionId, chatId: input.chatId },
        // WhatsApp epoch seconds first: createdAt has 1-second precision and ids are
        // random, so neither alone orders a fast exchange correctly.
        order: { timestamp: 'DESC', createdAt: 'DESC', id: 'DESC' },
        take: config.historyWindow + 1,
      });
      const turns: ChatMessage[] = rows
        .filter(row => row.body?.trim())
        .map(row => ({
          role: row.direction === MessageDirection.INCOMING ? ('user' as const) : ('assistant' as const),
          content: row.body,
        }))
        .reverse();
      const last = turns[turns.length - 1];
      if (last?.role === 'user' && last.content.trim() === input.question.trim()) turns.pop();
      return turns.slice(-config.historyWindow);
    } catch (error) {
      this.logger.warn('AI history load failed; answering without history', {
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  }

  /** Forward a fallback summary to the device owner or one rotator pick. Never throws. */
  private async forwardFallback(config: AiProviderConfig, input: AiChatInput, reason: AiFallbackReason): Promise<void> {
    if (config.forwardOnFallback === 'none' || !input.sessionId || input.isTest) return;
    try {
      let phone: string | null = null;
      if (config.forwardOnFallback === 'owner') {
        const settings = this.deviceSettings ? await this.deviceSettings.getSettings(input.sessionId) : null;
        phone = settings?.ownerPhone ?? null;
      } else if (config.forwardRotatorId) {
        phone = await this.rotatorService.pickNext(config.forwardRotatorId);
      }
      if (!phone) return;
      const messageService = this.resolveMessageService();
      if (!messageService) return;
      const who = input.senderName ?? input.senderPhone ?? 'pelanggan';
      const text =
        `AI tidak bisa menjawab (${reason}).\n` +
        `Pesan dari ${who}${input.senderPhone ? ` (${input.senderPhone})` : ''}:\n\n${input.question}`;
      await messageService.sendText(input.sessionId, { chatId: `${phone}@c.us`, text });
    } catch (error) {
      this.logger.warn('AI fallback forward failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async log(
    input: AiChatInput,
    startedAt: number,
    outcome: {
      retrievedCount: number;
      fallbackReason: AiFallbackReason;
      promptTokens?: number | null;
      completionTokens?: number | null;
    },
  ): Promise<void> {
    await this.aiService.recordLog({
      ownerId: input.ownerId,
      sessionId: input.sessionId ?? null,
      chatId: input.chatId ?? null,
      latencyMs: Date.now() - startedAt,
      promptTokens: outcome.promptTokens ?? null,
      completionTokens: outcome.completionTokens ?? null,
      retrievedCount: outcome.retrievedCount,
      fallbackReason: outcome.fallbackReason,
      isTest: input.isTest ?? false,
    });
  }

  private resolveMessageService(): MessageService | undefined {
    if (!this.messageService) {
      try {
        // Deferred require, same cycle-avoidance as AutomationRulesService (see class doc).
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { MessageService: token } = require('../message/message.service') as {
          MessageService: new (...args: never[]) => MessageService;
        };
        this.messageService = this.moduleRef?.get(token, { strict: false });
      } catch (error) {
        this.logger.warn('MessageService is not resolvable; AI sends are disabled', {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    }
    return this.messageService;
  }
}
