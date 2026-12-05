import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { userPart } from '../../engine/identity/wa-id';
import { LidMappingStoreService } from '../../engine/identity/lid-mapping-store.service';
import { evaluateFilters } from '../webhook/filters/filter-evaluator';
import type { MessageService } from '../message/message.service';
import { ConversationStateService } from '../conversation/conversation-state.service';
import { ChainingContext, ConversationState } from '../conversation/entities/conversation-state.entity';
import { resolveSenderPhone, senderDisplayName } from '../conversation/sender-identity';
import type { SubmissionService } from '../submission/submission.service';
import { AutomationRule } from './entities/automation-rule.entity';
import {
  ChainingConfigDto,
  ChainingYnSideDto,
  CreateAutomationRuleDto,
  UpdateAutomationRuleDto,
} from './dto/automation-rule.dto';
import {
  ChainingConfig,
  ChainingYnSide,
  INVALID_CHOICE_PREFIX,
  MAX_CHAINING_CHOICES,
  hasChaining,
  parseMenuInput,
  renderChainingReply,
} from './chaining-menu';

/** Entries above this size trigger a sweep of expired cooldowns before inserting the next one. */
const COOLDOWN_SWEEP_THRESHOLD = 10_000;

/**
 * Messages older than this never get an automated answer. A reconnect replays the offline-queued
 * backlog through the same inbound path; answering it would burst-reply every stale message — and
 * it is the unbounded arm of an autoreply-vs-autoreply loop, where each side answers the other's
 * queued message only after its own cooldown has long expired.
 */
const MAX_MESSAGE_AGE_SECONDS = 300;

/**
 * Single-message autoreply rules plus the Fonnte multi-step layer: evaluated on every inbound
 * message in a fixed order —
 *
 *   1. an active submission state consumes the message as a form answer (or its cancel word);
 *   2. an active chaining state consumes it as a menu pick;
 *   3. keyword triggers: submission forms first (a form keyword is an explicit opt-in flow a
 *      catch-all rule must not shadow), then automation rules in creation order (first match);
 *   4. no match → nothing.
 *
 * The reply is sent via `MessageService.sendText`, which the module graph cannot inject directly:
 * `MessageModule` imports `SessionModule`, and this module is imported BY `SessionModule` (the
 * projector calls `evaluateInbound`), so a constructor dependency here would close a module cycle.
 * `ModuleRef.get(..., { strict: false })` resolves it lazily at first use instead — the same escape
 * hatch `AuthService` uses. In unit contexts without a ModuleRef the evaluator logs and skips.
 * The submission service is resolved the same way: SubmissionModule needs the send path too, and
 * keeping both behind the lazy hatch leaves the module graph acyclic.
 */
@Injectable()
export class AutomationRulesService {
  private readonly logger = createLogger('AutomationRulesService');

  /** `${ruleId}:${chatId}` -> epoch ms until which the rule stays quiet in that chat. Per-process. */
  private readonly cooldowns = new Map<string, number>();

  private messageService?: MessageService;
  private submissionService?: SubmissionService;

  constructor(
    @InjectRepository(AutomationRule, 'data')
    private readonly ruleRepository: Repository<AutomationRule>,
    @Optional()
    private readonly moduleRef?: ModuleRef,
    @Optional()
    private readonly lidMappingStore?: LidMappingStoreService,
    @Optional()
    private readonly configService?: ConfigService,
    @Optional()
    private readonly conversationState?: ConversationStateService,
  ) {}

  async create(sessionId: string, dto: CreateAutomationRuleDto): Promise<AutomationRule> {
    // Per-session cap, the same shape (and softness) the webhook fan-out cap has: every inbound
    // message is evaluated against every rule of its session, so an unbounded count turns each
    // message into unbounded work. A concurrent create can race the count — the cap bounds
    // amplification, it is not an invariant. Rules already above it are left alone.
    const maxPerSession = this.configService?.get<number>('automation.maxPerSession', 32) ?? 32;
    if (maxPerSession > 0) {
      const existing = await this.ruleRepository.count({ where: { sessionId } });
      if (existing >= maxPerSession) {
        throw new BadRequestException(
          `Automation rule limit reached for this session (${existing}/${maxPerSession}); delete one before adding another`,
        );
      }
    }
    const chaining = dto.chaining ? await this.validateChaining(sessionId, dto.chaining) : null;
    const rule = this.ruleRepository.create({
      sessionId,
      name: dto.name,
      replyText: dto.replyText,
      conditions: dto.conditions ?? null,
      chaining,
      cooldownSeconds: dto.cooldownSeconds ?? 60,
      enabled: dto.enabled ?? true,
    });
    return this.ruleRepository.save(rule);
  }

  async findAll(sessionId: string): Promise<AutomationRule[]> {
    // id is the tiebreak: createdAt has 1-second precision on SQLite, so rules created together
    // would otherwise have an unstable order — and order here IS the evaluation order.
    return this.ruleRepository.find({ where: { sessionId }, order: { createdAt: 'ASC', id: 'ASC' } });
  }

  async findOne(sessionId: string, id: string): Promise<AutomationRule> {
    const rule = await this.ruleRepository.findOne({ where: { id, sessionId } });
    if (!rule) {
      throw new NotFoundException(`Automation rule ${id} not found`);
    }
    return rule;
  }

  async update(sessionId: string, id: string, dto: UpdateAutomationRuleDto): Promise<AutomationRule> {
    const rule = await this.findOne(sessionId, id);
    if (dto.name !== undefined) rule.name = dto.name;
    if (dto.replyText !== undefined) rule.replyText = dto.replyText;
    if (dto.conditions !== undefined) rule.conditions = dto.conditions;
    if (dto.cooldownSeconds !== undefined) rule.cooldownSeconds = dto.cooldownSeconds;
    if (dto.enabled !== undefined) rule.enabled = dto.enabled;
    if (dto.chaining !== undefined) {
      rule.chaining = dto.chaining ? await this.validateChaining(sessionId, dto.chaining, id) : null;
    }
    return this.ruleRepository.save(rule);
  }

  async remove(sessionId: string, id: string): Promise<void> {
    const rule = await this.findOne(sessionId, id);
    await this.ruleRepository.remove(rule);
  }

  /**
   * Semantic chaining validation beyond the DTO's shape checks: every menu entry must do
   * something (replyText and/or targetRuleId), targets must exist in the same session, a
   * rule may not target itself, and a yn prompt needs at least one configured side.
   * Returns the normalized config to persist (empty menu → null).
   */
  private async validateChaining(
    sessionId: string,
    dto: ChainingConfigDto,
    selfId?: string,
  ): Promise<ChainingConfig | null> {
    const targetIds = new Set<string>();
    const collectSide = (side: ChainingYnSideDto | undefined, where: string): ChainingYnSide | undefined => {
      if (!side) return undefined;
      if (!side.replyText && !side.targetRuleId) {
        throw new BadRequestException(`chaining.${where} needs replyText and/or targetRuleId`);
      }
      if (side.targetRuleId) targetIds.add(side.targetRuleId);
      return { replyText: side.replyText, targetRuleId: side.targetRuleId };
    };

    let choices: ChainingConfig['choices'];
    if (dto.choices !== undefined) {
      if (dto.choices.length < 1 || dto.choices.length > MAX_CHAINING_CHOICES) {
        throw new BadRequestException(`chaining.choices must hold 1–${MAX_CHAINING_CHOICES} entries`);
      }
      choices = dto.choices.map((choice, i) => {
        if (!choice.label?.trim()) {
          throw new BadRequestException(`chaining.choices[${i}].label must not be empty`);
        }
        if (!choice.replyText && !choice.targetRuleId) {
          throw new BadRequestException(`chaining.choices[${i}] needs replyText and/or targetRuleId`);
        }
        if (choice.targetRuleId) targetIds.add(choice.targetRuleId);
        return { label: choice.label.trim(), replyText: choice.replyText, targetRuleId: choice.targetRuleId };
      });
    }

    let yn: ChainingConfig['yn'];
    if (dto.yn !== undefined) {
      const yes = collectSide(dto.yn.yes, 'yn.yes');
      const no = collectSide(dto.yn.no, 'yn.no');
      if (!yes && !no) {
        throw new BadRequestException('chaining.yn needs at least one of yes/no configured');
      }
      yn = { yes, no };
    }

    if (!choices && !yn) return null;

    if (selfId && targetIds.has(selfId)) {
      throw new BadRequestException('A rule cannot target itself in its chaining menu');
    }
    for (const targetId of targetIds) {
      const target = await this.ruleRepository.findOne({ where: { id: targetId, sessionId }, select: { id: true } });
      if (!target) {
        throw new BadRequestException(`chaining target rule '${targetId}' not found in this session`);
      }
    }
    return { choices, yn };
  }

  /**
   * Evaluate one inbound message (see the class doc for the handling order).
   *
   * Called fire-and-forget from the projector's dispatch stage, which runs at most once per inbound
   * message (the UNIQUE(sessionId, waMessageId) insert oracle) — so a rule sees no engine re-fires.
   * Everything here must swallow its own failures: a broken rule, a dead DB or a refused send must
   * never surface into the receive path.
   *
   * `fromMe` is guarded HERE because the inbound path does not filter it — some engine deliveries
   * carry the account's own messages, and answering yourself is the shortest possible reply loop.
   */
  async evaluateInbound(sessionId: string, message: Record<string, unknown>): Promise<void> {
    if (message.fromMe === true) return;
    const chatId = typeof message.chatId === 'string' ? message.chatId : null;
    if (!chatId) return;
    // Freshness gate (see MAX_MESSAGE_AGE_SECONDS). A missing timestamp counts as fresh — losing
    // one legitimate reply to a mapper quirk is worse than answering a possibly old message once.
    const timestamp = typeof message.timestamp === 'number' ? message.timestamp : null;
    if (timestamp !== null && Date.now() / 1000 - timestamp > MAX_MESSAGE_AGE_SECONDS) return;

    const body = typeof message.body === 'string' ? message.body : '';
    // Same lid->phone resolution the webhook filter match uses, so a phone-valued sender condition
    // matches a lid-addressed sender identically in both places.
    const resolveLid = (jid: string): string | null => this.lidMappingStore?.getCached(userPart(jid)) ?? null;
    const senderPhone = resolveSenderPhone(message, resolveLid);
    const senderName = senderDisplayName(message);

    try {
      // (1)+(2) An in-flight conversation consumes the message before any keyword matching.
      // Each phase is fail-open on its own: a broken state store must not silence rules.
      if (senderPhone && this.conversationState) {
        try {
          const state = await this.conversationState.getActive(sessionId, senderPhone);
          if (state?.kind === 'submission') {
            await this.resolveSubmissionService()?.handleAnswer(state, body, senderName);
            return;
          }
          if (state?.kind === 'chaining') {
            const handled = await this.handleChainingInput(sessionId, state, body, senderPhone, senderName);
            if (handled) return;
            // The menu's rule vanished mid-conversation: state was cleared, fall through to triggers.
          }
        } catch (error) {
          this.logger.warn('Conversation state handling failed; falling through to triggers', {
            sessionId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // (3a) Submission form triggers.
      if (senderPhone) {
        try {
          const submissions = this.resolveSubmissionService();
          if (submissions) {
            const form = await submissions.findTrigger(sessionId, body);
            if (form) {
              await submissions.startFromInbound(form, { senderPhone, senderName, chatId });
              return;
            }
          }
        } catch (error) {
          this.logger.warn('Submission trigger lookup failed; falling through to rules', {
            sessionId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // (3b) Automation rules, first match wins.
      await this.evaluateRules(sessionId, message, resolveLid, { chatId, senderPhone, senderName });
    } catch (error) {
      this.logger.warn('Inbound automation evaluation failed', {
        sessionId,
        chatId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** The legacy rule path: first matching enabled rule replies (and opens its menu, if any). */
  private async evaluateRules(
    sessionId: string,
    message: Record<string, unknown>,
    resolveLid: (jid: string) => string | null,
    sender: { chatId: string; senderPhone: string | null; senderName: string | null },
  ): Promise<void> {
    let rules: AutomationRule[];
    try {
      rules = await this.ruleRepository.find({
        where: { sessionId, enabled: true },
        order: { createdAt: 'ASC', id: 'ASC' },
      });
    } catch (error) {
      this.logger.warn('Automation rule lookup failed', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (rules.length === 0) return;

    // First match wins: one inbound message never produces more than one automated reply, and rule
    // order (creation order) is the tiebreak the operator can reason about.
    const rule = rules.find(candidate =>
      evaluateFilters(candidate.conditions, 'message.received', message, resolveLid),
    );
    if (!rule) return;
    if (this.inCooldown(rule, sender.chatId)) return;
    // Enter the cooldown BEFORE the send: a burst of matching messages must collapse to one reply
    // even while the first send is still in flight.
    this.enterCooldown(rule, sender.chatId);

    const variables = {
      name: sender.senderName ?? sender.senderPhone ?? '',
      sender: sender.senderPhone ?? '',
    };
    const text = renderChainingReply(rule.replyText, rule.chaining, variables, false);
    const sent = await this.sendReply(sessionId, sender.chatId, text, rule.id);
    if (!sent) return;
    this.logger.log('Automation rule replied', { sessionId, ruleId: rule.id, chatId: sender.chatId });

    // A chaining rule opens its menu only once the menu text actually went out.
    if (sent && sender.senderPhone && this.conversationState && hasChaining(rule.chaining)) {
      const context: ChainingContext = {
        chatId: sender.chatId,
        rootRuleId: rule.id,
        currentRuleId: rule.id,
        senderName: sender.senderName ?? undefined,
      };
      await this.conversationState.start(sessionId, sender.senderPhone, 'chaining', rule.id, context);
    }
  }

  /**
   * One menu interaction. Returns false only when the menu's rule is gone (state cleared,
   * caller falls through to keyword triggers); every other outcome consumes the message.
   * State transitions apply only after the corresponding send succeeds, so a dead engine
   * leaves the menu where it was and the sender can simply pick again.
   */
  private async handleChainingInput(
    sessionId: string,
    state: ConversationState,
    body: string,
    senderPhone: string,
    senderName: string | null,
  ): Promise<boolean> {
    const context = state.context as ChainingContext;
    const current = await this.ruleRepository.findOne({ where: { id: context.currentRuleId, sessionId } });
    if (!current || !current.enabled || !hasChaining(current.chaining)) {
      await this.conversationState?.clearById(state.id);
      return false;
    }
    const variables = {
      name: senderName ?? context.senderName ?? senderPhone,
      sender: senderPhone,
    };
    const inSubMenu = context.currentRuleId !== context.rootRuleId;
    const input = parseMenuInput(body, current.chaining);

    if (input.kind === 'home') {
      const root = inSubMenu
        ? await this.ruleRepository.findOne({ where: { id: context.rootRuleId, sessionId } })
        : current;
      if (!root || !root.enabled || !hasChaining(root.chaining)) {
        await this.conversationState?.clearById(state.id);
        return false;
      }
      const sent = await this.sendReply(
        sessionId,
        context.chatId,
        renderChainingReply(root.replyText, root.chaining, variables, false),
        root.id,
      );
      if (sent) {
        await this.conversationState?.progress(state, {
          context: { ...context, currentRuleId: root.id, senderName: senderName ?? context.senderName },
        });
      }
      return true;
    }

    const side: ChainingYnSide | undefined =
      input.kind === 'choice'
        ? current.chaining.choices?.[input.index]
        : input.kind === 'yn'
          ? input.yes
            ? current.chaining.yn?.yes
            : current.chaining.yn?.no
          : undefined;

    if (input.kind === 'invalid' || !side) {
      const menu = renderChainingReply(current.replyText, current.chaining, variables, inSubMenu);
      const sent = await this.sendReply(sessionId, context.chatId, `${INVALID_CHOICE_PREFIX}\n\n${menu}`, current.id);
      if (sent) await this.conversationState?.progress(state, {});
      return true;
    }

    if (side.targetRuleId) {
      const target = await this.ruleRepository.findOne({ where: { id: side.targetRuleId, sessionId } });
      if (!target || !target.enabled) {
        const menu = renderChainingReply(current.replyText, current.chaining, variables, inSubMenu);
        const sent = await this.sendReply(sessionId, context.chatId, `${INVALID_CHOICE_PREFIX}\n\n${menu}`, current.id);
        if (sent) await this.conversationState?.progress(state, {});
        return true;
      }
      const sent = await this.sendReply(
        sessionId,
        context.chatId,
        renderChainingReply(target.replyText, target.chaining, variables, target.id !== context.rootRuleId),
        target.id,
      );
      if (!sent) return true;
      if (hasChaining(target.chaining)) {
        await this.conversationState?.progress(state, {
          context: { ...context, currentRuleId: target.id, senderName: senderName ?? context.senderName },
        });
      } else {
        await this.conversationState?.clearById(state.id);
      }
      return true;
    }

    // Terminal replyText pick.
    const sent = await this.sendReply(
      sessionId,
      context.chatId,
      renderChainingReply(side.replyText ?? '', null, variables, false),
      current.id,
    );
    if (sent) await this.conversationState?.clearById(state.id);
    return true;
  }

  /** Send one automated reply; false (never throws) when the send path refuses. */
  private async sendReply(sessionId: string, chatId: string, text: string, ruleId: string): Promise<boolean> {
    try {
      const messageService = this.resolveMessageService();
      if (!messageService) return false;
      await messageService.sendText(sessionId, { chatId, text });
      return true;
    } catch (error) {
      // The send path already persisted/audited its own failure; here it only must not propagate.
      this.logger.warn('Automation rule reply failed', {
        sessionId,
        ruleId,
        chatId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private resolveMessageService(): MessageService | undefined {
    if (!this.messageService) {
      try {
        // Deferred require, not a static import: a value-import of MessageService here closes the
        // file cycle session (projector) -> automation -> message -> session, and whichever class
        // evaluates last in that cycle is `undefined` while Nest builds the graph. By reply time
        // every module is loaded, so requiring the token lazily sidesteps the cycle entirely.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { MessageService: token } = require('../message/message.service') as {
          MessageService: new (...args: never[]) => MessageService;
        };
        this.messageService = this.moduleRef?.get(token, { strict: false });
      } catch (error) {
        this.logger.warn('MessageService is not resolvable; automation replies are disabled', {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    }
    return this.messageService;
  }

  private resolveSubmissionService(): SubmissionService | undefined {
    if (!this.submissionService) {
      try {
        // Same lazy-require hatch as MessageService: SubmissionModule needs the send path
        // (MessageModule -> SessionModule), so a static import here would close the cycle
        // session -> automation -> submission -> message -> session.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { SubmissionService: token } = require('../submission/submission.service') as {
          SubmissionService: new (...args: never[]) => SubmissionService;
        };
        const resolved = this.moduleRef?.get(token, { strict: false });
        // A wiring that resolves something else under this token (unit stubs) must not
        // masquerade as the submission runtime.
        if (resolved && typeof resolved.findTrigger === 'function') {
          this.submissionService = resolved;
        }
      } catch (error) {
        this.logger.warn('SubmissionService is not resolvable; submission forms are disabled', {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    }
    return this.submissionService;
  }

  private inCooldown(rule: AutomationRule, chatId: string): boolean {
    if (!rule.cooldownSeconds) return false;
    const until = this.cooldowns.get(`${rule.id}:${chatId}`);
    return until !== undefined && until > Date.now();
  }

  private enterCooldown(rule: AutomationRule, chatId: string): void {
    if (!rule.cooldownSeconds) return;
    if (this.cooldowns.size >= COOLDOWN_SWEEP_THRESHOLD) {
      const now = Date.now();
      for (const [key, until] of this.cooldowns) {
        if (until <= now) this.cooldowns.delete(key);
      }
    }
    this.cooldowns.set(`${rule.id}:${chatId}`, Date.now() + rule.cooldownSeconds * 1000);
  }
}
