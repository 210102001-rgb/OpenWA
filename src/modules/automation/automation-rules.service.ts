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
import type { FlowRuntimeService } from '../flow/flow-runtime.service';
import type { AiReplyService } from '../ai/ai-reply.service';
import { ActorContext } from '../auth/actor-context';
import { normalizePhone } from '../phonebook/phone.util';
import { RotatorService } from '../rotator/rotator.service';
import { DeviceSettingsService } from '../device-settings/device-settings.service';
import { SessionSettings, defaultSessionSettings } from '../device-settings/entities/session-settings.entity';
import { AutomationResponseType, AutomationRule } from './entities/automation-rule.entity';
import {
  AUTOMATION_FORWARD_MAX_RECIPIENTS,
  AUTOMATION_POLL_MAX_OPTIONS,
  AUTOMATION_POLL_MIN_OPTIONS,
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

/** Quiet period per chat for the settings default reply (no rule matched). */
const DEFAULT_REPLY_COOLDOWN_SECONDS = 60;

/** Quiet period per chat for owner notifications — an owner must not be spammed per message. */
const OWNER_NOTIFICATION_COOLDOWN_SECONDS = 300;

/** Longest inbound body quoted into an owner notification. */
const OWNER_NOTIFICATION_BODY_MAX_CHARS = 500;

/** The rule fields whose combination must validate as a whole (create and merged update). */
interface RuleConfigCandidate {
  responseType: AutomationResponseType;
  replyText: string;
  pollName: string | null;
  pollOptions: string[] | null;
  pollAllowMultipleAnswers: boolean;
  forwardTo: string[] | null;
  forwardRotatorId: string | null;
  quickReplyId: string | null;
  chaining: ChainingConfig | null;
}

/**
 * Single-message autoreply rules plus the Fonnte multi-step layer: evaluated on every inbound
 * message in a fixed order —
 *
 *   1. an active submission state consumes the message as a form answer (or its cancel word);
 *   2. an active chaining state consumes it as a menu pick;
 *   3. an active flow state consumes it (wait_reply capture, exit keyword, delay record,
 *      or a failed-send retry);
 *   4. keyword triggers: submission forms first (a form keyword is an explicit opt-in flow a
 *      catch-all rule must not shadow), then automation rules in creation order (first match);
 *   5. no match → the settings default reply, when enabled.
 *
 * Device settings gate steps 4–5 (never state consumption): the chat kind must fall
 * inside `autoreplyScope`, and `responseSource` picks the engine — 'autoreply' runs
 * steps 4–5, 'flow' evaluates flow start triggers, 'ai' runs the AI reply pipeline,
 * 'spreadsheet' is a guarded no-op (deferred). A matched rule answers
 * with text (its own or a quick reply's) or a poll, then forwards the inbound message to
 * its fixed recipients plus one rotator pick. Owner notifications fire for messages that
 * reach step 3 unconsumed.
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
  private flowRuntimeService?: FlowRuntimeService;
  private aiReplyService?: AiReplyService;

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
    // Optional so pre-Fase-3 unit wirings keep constructing: absent means default settings
    // and no rotator picks (the module graph always provides both).
    @Optional()
    private readonly rotatorService?: RotatorService,
    @Optional()
    private readonly deviceSettings?: DeviceSettingsService,
  ) {}

  async create(sessionId: string, dto: CreateAutomationRuleDto, actor?: ActorContext): Promise<AutomationRule> {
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
    const config = await this.validateRuleConfig(
      sessionId,
      {
        responseType: dto.responseType ?? 'text',
        replyText: dto.replyText ?? '',
        pollName: dto.pollName ?? null,
        pollOptions: dto.pollOptions ?? null,
        pollAllowMultipleAnswers: dto.pollAllowMultipleAnswers ?? false,
        forwardTo: dto.forwardTo ?? null,
        forwardRotatorId: dto.forwardRotatorId ?? null,
        quickReplyId: dto.quickReplyId ?? null,
        chaining,
      },
      actor,
    );
    const rule = this.ruleRepository.create({
      sessionId,
      name: dto.name,
      conditions: dto.conditions ?? null,
      cooldownSeconds: dto.cooldownSeconds ?? 60,
      enabled: dto.enabled ?? true,
      ...config,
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

  async update(
    sessionId: string,
    id: string,
    dto: UpdateAutomationRuleDto,
    actor?: ActorContext,
  ): Promise<AutomationRule> {
    const rule = await this.findOne(sessionId, id);
    if (dto.name !== undefined) rule.name = dto.name;
    if (dto.conditions !== undefined) rule.conditions = dto.conditions;
    if (dto.cooldownSeconds !== undefined) rule.cooldownSeconds = dto.cooldownSeconds;
    if (dto.enabled !== undefined) rule.enabled = dto.enabled;
    // The response configuration validates as a merged whole: switching responseType (or
    // clearing one half of a pair) re-checks the combination the rule would end up with,
    // so a partial patch cannot strand a poll without options or a text rule with no text.
    const chaining =
      dto.chaining !== undefined
        ? dto.chaining
          ? await this.validateChaining(sessionId, dto.chaining, id)
          : null
        : rule.chaining;
    const config = await this.validateRuleConfig(
      sessionId,
      {
        responseType: dto.responseType ?? rule.responseType,
        replyText: dto.replyText ?? rule.replyText,
        pollName: dto.pollName !== undefined ? dto.pollName : rule.pollName,
        pollOptions: dto.pollOptions !== undefined ? dto.pollOptions : rule.pollOptions,
        pollAllowMultipleAnswers: dto.pollAllowMultipleAnswers ?? rule.pollAllowMultipleAnswers,
        forwardTo: dto.forwardTo !== undefined ? dto.forwardTo : rule.forwardTo,
        forwardRotatorId: dto.forwardRotatorId !== undefined ? dto.forwardRotatorId : rule.forwardRotatorId,
        quickReplyId: dto.quickReplyId !== undefined ? dto.quickReplyId : rule.quickReplyId,
        chaining,
      },
      actor,
    );
    Object.assign(rule, config);
    return this.ruleRepository.save(rule);
  }

  /**
   * Semantic validation of the response configuration beyond DTO shape checks. Returns the
   * normalized config to persist (trimmed poll fields, normalized/deduped forward numbers).
   * Cross-resource references (quick reply in this session, rotator pool owned by the actor)
   * are 400s, not 404s: the rule write is what is invalid. Without an actor (internal/unit
   * callers) the rotator check degrades to existence only.
   */
  private async validateRuleConfig(
    sessionId: string,
    candidate: RuleConfigCandidate,
    actor?: ActorContext,
  ): Promise<RuleConfigCandidate> {
    const config: RuleConfigCandidate = { ...candidate };

    if (config.responseType === 'poll') {
      const pollName = config.pollName?.trim() ?? '';
      if (!pollName) {
        throw new BadRequestException('pollName is required when responseType is "poll"');
      }
      config.pollName = pollName;
      const options = (config.pollOptions ?? []).map(option => option.trim());
      if (options.length < AUTOMATION_POLL_MIN_OPTIONS || options.length > AUTOMATION_POLL_MAX_OPTIONS) {
        throw new BadRequestException(
          `pollOptions must hold ${AUTOMATION_POLL_MIN_OPTIONS}–${AUTOMATION_POLL_MAX_OPTIONS} entries when responseType is "poll"`,
        );
      }
      if (options.some(option => option.length === 0)) {
        throw new BadRequestException('pollOptions entries must not be empty');
      }
      config.pollOptions = options;
      if (config.chaining) {
        throw new BadRequestException('A poll rule cannot carry a chaining menu');
      }
      if (config.quickReplyId) {
        throw new BadRequestException('A poll rule cannot reference a quick reply');
      }
    } else {
      if (!config.replyText.trim() && !config.quickReplyId) {
        throw new BadRequestException('replyText or quickReplyId is required when responseType is "text"');
      }
      if (config.quickReplyId) {
        const text = this.deviceSettings
          ? await this.deviceSettings.resolveQuickReplyText(sessionId, config.quickReplyId)
          : null;
        if (text === null) {
          throw new BadRequestException(`quickReplyId '${config.quickReplyId}' not found in this session`);
        }
      }
      // Poll fields ride along untouched on a text rule (switching back to poll re-validates).
      config.pollName = config.pollName?.trim() || null;
      config.pollOptions = config.pollOptions?.map(option => option.trim()) ?? null;
    }

    config.forwardTo = this.normalizeForwardTo(config.forwardTo);

    if (config.forwardRotatorId) {
      await this.assertRotatorReference(config.forwardRotatorId, actor);
    }

    return config;
  }

  private normalizeForwardTo(forwardTo: string[] | null): string[] | null {
    if (!forwardTo || forwardTo.length === 0) return null;
    if (forwardTo.length > AUTOMATION_FORWARD_MAX_RECIPIENTS) {
      throw new BadRequestException(`forwardTo may contain at most ${AUTOMATION_FORWARD_MAX_RECIPIENTS} recipients`);
    }
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const [index, entry] of forwardTo.entries()) {
      let phone: string;
      try {
        phone = normalizePhone(entry);
      } catch {
        throw new BadRequestException(`forwardTo[${index}] '${entry}' is not a valid phone number`);
      }
      if (!seen.has(phone)) {
        seen.add(phone);
        normalized.push(phone);
      }
    }
    return normalized.length > 0 ? normalized : null;
  }

  private async assertRotatorReference(forwardRotatorId: string, actor?: ActorContext): Promise<void> {
    if (!this.rotatorService) {
      throw new BadRequestException(`forwardRotatorId '${forwardRotatorId}' cannot be verified`);
    }
    if (!actor) {
      if (!(await this.rotatorService.exists(forwardRotatorId))) {
        throw new BadRequestException(`forwardRotatorId '${forwardRotatorId}' not found`);
      }
      return;
    }
    try {
      await this.rotatorService.findOne(actor, forwardRotatorId);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new BadRequestException(`forwardRotatorId '${forwardRotatorId}' not found for this owner`);
      }
      throw error;
    }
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
    const settings = await this.loadSettings(sessionId);

    try {
      // (1)+(2) An in-flight conversation consumes the message before any keyword matching.
      // Each phase is fail-open on its own: a broken state store must not silence rules.
      // State consumption is deliberately NOT gated by the device settings below: a form or
      // menu already in flight must keep answering even if the scope/source changed mid-chat.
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
          if (state?.kind === 'flow') {
            const handled = await this.resolveFlowRuntimeService()?.handleStateMessage(
              state,
              message,
              { chatId, senderPhone, senderName },
              resolveLid,
            );
            if (handled) return;
            // The flow vanished mid-run (or the runtime is unavailable): state was
            // cleared where applicable; fall through to triggers.
          }
        } catch (error) {
          this.logger.warn('Conversation state handling failed; falling through to triggers', {
            sessionId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // The message reached the trigger/rule stage unconsumed: notify the owner (independent
      // of the autoreply gates — the owner wants to know a chat arrived whoever answers it).
      await this.notifyOwner(sessionId, settings, { chatId, senderPhone, senderName, body });

      // Device-settings gates for everything automated that FOLLOWS: an out-of-scope
      // chat kind silences every engine; `responseSource` then picks which engine
      // answers — the autoreply rules below, the flow engine, or the AI pipeline.
      const isGroup = message.isGroup === true;
      const inScope =
        settings.autoreplyScope === 'both' ||
        (settings.autoreplyScope === 'group' && isGroup) ||
        (settings.autoreplyScope === 'personal' && !isGroup);
      if (!inScope) return;

      if (settings.responseSource === 'flow') {
        // Flow triggers replace the rule pipeline wholesale (submission keyword
        // triggers stay silent too; forms start from flow start_submission nodes).
        if (senderPhone) {
          await this.resolveFlowRuntimeService()?.evaluateTriggers(
            sessionId,
            message,
            { chatId, senderPhone, senderName },
            resolveLid,
          );
        }
        return;
      }
      if (settings.responseSource === 'ai') {
        // Text only: a media-only message carries no question to answer.
        if (senderPhone && body.trim()) {
          await this.resolveAiReplyService()?.handleInbound(sessionId, {
            chatId,
            question: body,
            senderName,
            senderPhone,
          });
        }
        return;
      }
      if (settings.responseSource === 'spreadsheet') {
        // Deferred: spreadsheet-driven replies are not built yet; stay silent rather
        // than falling back to rules the owner did not choose.
        return;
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
      const matched = await this.evaluateRules(
        sessionId,
        message,
        resolveLid,
        {
          chatId,
          senderPhone,
          senderName,
        },
        settings,
      );

      // (4) No rule matched: the settings default reply, when enabled.
      if (!matched) {
        await this.sendDefaultReply(sessionId, settings, { chatId, senderPhone, senderName });
      }
    } catch (error) {
      this.logger.warn('Inbound automation evaluation failed', {
        sessionId,
        chatId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * The rule path: first matching enabled rule replies (and opens its menu, if any).
   * Returns true when a rule matched — even if its cooldown or a failed send suppressed
   * the reply — so the caller knows the default reply must stay silent.
   */
  private async evaluateRules(
    sessionId: string,
    message: Record<string, unknown>,
    resolveLid: (jid: string) => string | null,
    sender: { chatId: string; senderPhone: string | null; senderName: string | null },
    settings: SessionSettings,
  ): Promise<boolean> {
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
      return false;
    }
    if (rules.length === 0) return false;

    // First match wins: one inbound message never produces more than one automated reply, and rule
    // order (creation order) is the tiebreak the operator can reason about.
    const rule = rules.find(candidate =>
      evaluateFilters(candidate.conditions, 'message.received', message, resolveLid),
    );
    if (!rule) return false;
    if (this.inCooldown(rule, sender.chatId)) return true;
    // Enter the cooldown BEFORE the send: a burst of matching messages must collapse to one reply
    // even while the first send is still in flight.
    this.enterCooldown(rule, sender.chatId);

    const variables = {
      name: sender.senderName ?? sender.senderPhone ?? '',
      sender: sender.senderPhone ?? '',
    };
    const sent =
      rule.responseType === 'poll'
        ? await this.sendPollReply(sessionId, sender.chatId, rule, variables)
        : await this.sendTextRuleReply(sessionId, sender.chatId, rule, variables);
    if (!sent) return true;
    this.logger.log('Automation rule replied', { sessionId, ruleId: rule.id, chatId: sender.chatId });

    // Forwarding rides a successful reply; its own failures never undo the reply.
    await this.forwardInbound(sessionId, rule, message, settings, sender, variables);

    // A chaining rule opens its menu only once the menu text actually went out — and only
    // text rules chain (a poll rule cannot carry a menu; validation enforces it).
    if (rule.responseType === 'text' && sender.senderPhone && this.conversationState && hasChaining(rule.chaining)) {
      const context: ChainingContext = {
        chatId: sender.chatId,
        rootRuleId: rule.id,
        currentRuleId: rule.id,
        senderName: sender.senderName ?? undefined,
      };
      await this.conversationState.start(sessionId, sender.senderPhone, 'chaining', rule.id, context);
    }
    return true;
  }

  /** The text a rule answers with: its quick reply's current text when referenced, else its own. */
  private async resolveRuleText(sessionId: string, rule: AutomationRule): Promise<string> {
    if (!rule.quickReplyId || !this.deviceSettings) return rule.replyText;
    try {
      // Dangling reference (quick reply deleted after the rule was written): fall back to
      // the rule's stored replyText instead of failing the reply.
      return (await this.deviceSettings.resolveQuickReplyText(sessionId, rule.quickReplyId)) ?? rule.replyText;
    } catch (error) {
      this.logger.warn('Quick reply lookup failed; using the rule replyText', {
        sessionId,
        ruleId: rule.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return rule.replyText;
    }
  }

  /** Text rule reply: the quick reply's current text when referenced, else the rule's own. */
  private async sendTextRuleReply(
    sessionId: string,
    chatId: string,
    rule: AutomationRule,
    variables: { name: string; sender: string },
  ): Promise<boolean> {
    const text = renderChainingReply(await this.resolveRuleText(sessionId, rule), rule.chaining, variables, false);
    if (!text) {
      this.logger.warn('Automation rule has no reply text to send', { sessionId, ruleId: rule.id, chatId });
      return false;
    }
    return this.sendReply(sessionId, chatId, text, rule.id);
  }

  /** Poll rule reply: {name}/{sender} substituted into the question and every choice. */
  private async sendPollReply(
    sessionId: string,
    chatId: string,
    rule: AutomationRule,
    variables: { name: string; sender: string },
  ): Promise<boolean> {
    const name = rule.pollName ? renderChainingReply(rule.pollName, null, variables, false) : '';
    const options = (rule.pollOptions ?? []).map(option => renderChainingReply(option, null, variables, false));
    if (!name || options.length < AUTOMATION_POLL_MIN_OPTIONS || options.some(option => !option)) {
      // Write-time validation makes this unreachable for API-written rules; a hand-edited row
      // must degrade to silence, never to a malformed poll send.
      this.logger.warn('Automation poll rule is missing its poll configuration', {
        sessionId,
        ruleId: rule.id,
        chatId,
      });
      return false;
    }
    try {
      const messageService = this.resolveMessageService();
      if (!messageService) return false;
      await messageService.sendPoll(sessionId, {
        chatId,
        name,
        options,
        allowMultipleAnswers: rule.pollAllowMultipleAnswers,
      });
      return true;
    } catch (error) {
      this.logger.warn('Automation rule poll failed', {
        sessionId,
        ruleId: rule.id,
        chatId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /**
   * Forward the inbound message to the rule's fixed recipients plus one rotator pick.
   * Media goes through the engine forward when the settings allow attachments and the
   * message carries media; any failure degrades that recipient to a text summary.
   */
  private async forwardInbound(
    sessionId: string,
    rule: AutomationRule,
    message: Record<string, unknown>,
    settings: SessionSettings,
    sender: { chatId: string; senderPhone: string | null; senderName: string | null },
    variables: { name: string; sender: string },
  ): Promise<void> {
    const recipients = [...(rule.forwardTo ?? [])];
    if (rule.forwardRotatorId && this.rotatorService) {
      try {
        const pick = await this.rotatorService.pickNext(rule.forwardRotatorId);
        if (pick && !recipients.includes(pick)) recipients.push(pick);
      } catch (error) {
        this.logger.warn('Rotator pick failed; forwarding to fixed recipients only', {
          sessionId,
          ruleId: rule.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (recipients.length === 0) return;

    const messageService = this.resolveMessageService();
    if (!messageService) return;
    const messageId = typeof message.id === 'string' && message.id ? message.id : null;
    const hasMedia = message.hasMedia === true || message.media != null;
    const body = typeof message.body === 'string' ? message.body : '';
    const summary = `Pesan dari ${variables.name} (${variables.sender}):\n\n${body || '(pesan media)'}`;

    for (const phone of recipients) {
      const toChatId = `${phone}@c.us`;
      let forwarded = false;
      if (settings.forwardAttachment && messageId && hasMedia) {
        try {
          await messageService.forward(sessionId, { fromChatId: sender.chatId, toChatId, messageId });
          forwarded = true;
        } catch (error) {
          this.logger.warn('Media forward failed; falling back to a text summary', {
            sessionId,
            ruleId: rule.id,
            toChatId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (!forwarded) {
        try {
          await messageService.sendText(sessionId, { chatId: toChatId, text: summary });
        } catch (error) {
          this.logger.warn('Automation forward failed', {
            sessionId,
            ruleId: rule.id,
            toChatId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
  }

  /** Settings fallback when no rule matched. Cooldown-bounded per chat like a rule. */
  private async sendDefaultReply(
    sessionId: string,
    settings: SessionSettings,
    sender: { chatId: string; senderPhone: string | null; senderName: string | null },
  ): Promise<void> {
    if (!settings.defaultReplyEnabled || !settings.defaultReplyText?.trim()) return;
    const key = `default:${sessionId}:${sender.chatId}`;
    if (this.inCooldownKey(key)) return;
    this.enterCooldownKey(key, DEFAULT_REPLY_COOLDOWN_SECONDS);
    const variables = {
      name: sender.senderName ?? sender.senderPhone ?? '',
      sender: sender.senderPhone ?? '',
    };
    const text = renderChainingReply(settings.defaultReplyText, null, variables, false);
    const sent = await this.sendReply(sessionId, sender.chatId, text, 'default-reply');
    if (sent) {
      this.logger.log('Default reply sent', { sessionId, chatId: sender.chatId });
    }
  }

  /** Tell the device owner a chat arrived (never when the owner wrote it themselves). */
  private async notifyOwner(
    sessionId: string,
    settings: SessionSettings,
    sender: { chatId: string; senderPhone: string | null; senderName: string | null; body: string },
  ): Promise<void> {
    if (!settings.ownerNotificationEnabled || !settings.ownerPhone || !sender.senderPhone) return;
    if (sender.senderPhone === settings.ownerPhone) return;
    const key = `ownernotif:${sessionId}:${sender.chatId}`;
    if (this.inCooldownKey(key)) return;
    this.enterCooldownKey(key, OWNER_NOTIFICATION_COOLDOWN_SECONDS);
    const name = sender.senderName ?? sender.senderPhone;
    const body = sender.body.slice(0, OWNER_NOTIFICATION_BODY_MAX_CHARS);
    const text = `Pesan masuk dari ${name} (${sender.senderPhone}):\n\n${body}`;
    try {
      const messageService = this.resolveMessageService();
      if (!messageService) return;
      await messageService.sendText(sessionId, { chatId: `${settings.ownerPhone}@c.us`, text });
    } catch (error) {
      this.logger.warn('Owner notification failed', {
        sessionId,
        chatId: sender.chatId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Session settings, fail-open: absent service or a failed read means the defaults. */
  private async loadSettings(sessionId: string): Promise<SessionSettings> {
    if (!this.deviceSettings) return defaultSessionSettings(sessionId);
    try {
      return await this.deviceSettings.getSettings(sessionId);
    } catch (error) {
      this.logger.warn('Session settings lookup failed; using defaults', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return defaultSessionSettings(sessionId);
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
        renderChainingReply(await this.resolveRuleText(sessionId, root), root.chaining, variables, false),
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
      const menu = renderChainingReply(
        await this.resolveRuleText(sessionId, current),
        current.chaining,
        variables,
        inSubMenu,
      );
      const sent = await this.sendReply(sessionId, context.chatId, `${INVALID_CHOICE_PREFIX}\n\n${menu}`, current.id);
      if (sent) await this.conversationState?.progress(state, {});
      return true;
    }

    if (side.targetRuleId) {
      const target = await this.ruleRepository.findOne({ where: { id: side.targetRuleId, sessionId } });
      if (!target || !target.enabled) {
        const menu = renderChainingReply(
          await this.resolveRuleText(sessionId, current),
          current.chaining,
          variables,
          inSubMenu,
        );
        const sent = await this.sendReply(sessionId, context.chatId, `${INVALID_CHOICE_PREFIX}\n\n${menu}`, current.id);
        if (sent) await this.conversationState?.progress(state, {});
        return true;
      }
      // A poll target answers with its poll and ends the menu (poll rules carry no chaining).
      if (target.responseType === 'poll') {
        const sent = await this.sendPollReply(sessionId, context.chatId, target, variables);
        if (sent) await this.conversationState?.clearById(state.id);
        return true;
      }
      const sent = await this.sendReply(
        sessionId,
        context.chatId,
        renderChainingReply(
          await this.resolveRuleText(sessionId, target),
          target.chaining,
          variables,
          target.id !== context.rootRuleId,
        ),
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

  private resolveFlowRuntimeService(): FlowRuntimeService | undefined {
    if (!this.flowRuntimeService) {
      try {
        // Same lazy-require hatch as SubmissionService: the flow runtime reaches the
        // send path (MessageModule -> SessionModule), so a static import here would
        // close the cycle session -> automation -> flow -> message -> session.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { FlowRuntimeService: token } = require('../flow/flow-runtime.service') as {
          FlowRuntimeService: new (...args: never[]) => FlowRuntimeService;
        };
        const resolved = this.moduleRef?.get(token, { strict: false });
        if (resolved && typeof resolved.evaluateTriggers === 'function') {
          this.flowRuntimeService = resolved;
        }
      } catch (error) {
        this.logger.warn('FlowRuntimeService is not resolvable; flows are disabled', {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    }
    return this.flowRuntimeService;
  }

  private resolveAiReplyService(): AiReplyService | undefined {
    if (!this.aiReplyService) {
      try {
        // Same lazy-require hatch as FlowRuntimeService (the AI pipeline sends too).
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { AiReplyService: token } = require('../ai/ai-reply.service') as {
          AiReplyService: new (...args: never[]) => AiReplyService;
        };
        const resolved = this.moduleRef?.get(token, { strict: false });
        if (resolved && typeof resolved.handleInbound === 'function') {
          this.aiReplyService = resolved;
        }
      } catch (error) {
        this.logger.warn('AiReplyService is not resolvable; AI replies are disabled', {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    }
    return this.aiReplyService;
  }

  private inCooldown(rule: AutomationRule, chatId: string): boolean {
    if (!rule.cooldownSeconds) return false;
    return this.inCooldownKey(`${rule.id}:${chatId}`);
  }

  private enterCooldown(rule: AutomationRule, chatId: string): void {
    if (!rule.cooldownSeconds) return;
    this.enterCooldownKey(`${rule.id}:${chatId}`, rule.cooldownSeconds);
  }

  private inCooldownKey(key: string): boolean {
    const until = this.cooldowns.get(key);
    return until !== undefined && until > Date.now();
  }

  private enterCooldownKey(key: string, seconds: number): void {
    if (this.cooldowns.size >= COOLDOWN_SWEEP_THRESHOLD) {
      const now = Date.now();
      for (const [existingKey, until] of this.cooldowns) {
        if (until <= now) this.cooldowns.delete(existingKey);
      }
    }
    this.cooldowns.set(key, Date.now() + seconds * 1000);
  }
}
