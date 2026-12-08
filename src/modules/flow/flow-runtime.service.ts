import { Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import type { MessageService } from '../message/message.service';
import { ConversationStateService, FLOW_TTL_MS } from '../conversation/conversation-state.service';
import { ConversationState, FlowContext } from '../conversation/entities/conversation-state.entity';
import { normalizeText } from '../conversation/sender-identity';
import { evaluateFilters, LidResolver } from '../webhook/filters/filter-evaluator';
import { RotatorService } from '../rotator/rotator.service';
import { SubmissionService } from '../submission/submission.service';
import { AiReplyService } from '../ai/ai-reply.service';
import { Flow } from './entities/flow.entity';
import { FlowRunOutcome, FlowPort, FlowRunState, extractPollChoice, runFlow, stateMessageRecord } from './flow-engine';
import { ForwardNodeData, StartNodeData, WaitReplyNodeData, findStartNode, nodeData, outgoingEdge } from './flow-types';

export interface FlowSender {
  chatId: string;
  senderPhone: string;
  senderName: string | null;
}

const MAX_CAPTURED_REPLY_LENGTH = 4096;

/**
 * Live flow execution: trigger evaluation, in-flight state consumption, and scheduler
 * resumes (wait timeouts + delays). Runs ride the shared conversation-state store
 * (kind 'flow', one row per sender) so a flow, a chaining menu, and a submission can
 * never fight over a chat — starting one replaces the others.
 *
 * MessageService is resolved lazily via ModuleRef (the automation module's escape
 * hatch): MessageModule imports SessionModule, and SessionModule reaches this runtime
 * through the projector, so a constructor dependency would close a module cycle.
 * Everything here swallows its own failures — a broken flow must never surface into
 * the receive path.
 */
@Injectable()
export class FlowRuntimeService {
  private readonly logger = createLogger('FlowRuntimeService');

  private messageService?: MessageService;

  constructor(
    @InjectRepository(Flow, 'main')
    private readonly flowRepository: Repository<Flow>,
    private readonly conversationState: ConversationStateService,
    private readonly rotatorService: RotatorService,
    private readonly submissionService: SubmissionService,
    private readonly aiReplyService: AiReplyService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  // ── Trigger stage ──────────────────────────────────────────────────────────

  /**
   * Evaluate enabled flows for a session in trigger order (priority ASC, then creation
   * order); the first whose start trigger matches runs. Returns true when a flow ran.
   */
  async evaluateTriggers(
    sessionId: string,
    message: Record<string, unknown>,
    sender: FlowSender,
    resolveLid?: LidResolver,
  ): Promise<boolean> {
    try {
      const flows = await this.flowRepository.find({
        where: { sessionId, enabled: true },
        order: { priority: 'ASC', createdAt: 'ASC', id: 'ASC' },
      });
      for (const flow of flows) {
        if (!this.triggerMatches(flow, message, resolveLid)) continue;
        await this.startRun(flow, message, sender, resolveLid);
        return true;
      }
      return false;
    } catch (error) {
      this.logger.warn('Flow trigger evaluation failed', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private triggerMatches(flow: Flow, message: Record<string, unknown>, resolveLid?: LidResolver): boolean {
    const start = findStartNode(flow.definition);
    if (!start) return false;
    const data = nodeData<StartNodeData>(start);
    if (data.anyMessage === true) return true;
    return evaluateFilters(data.filters, 'message.received', message, resolveLid);
  }

  private async startRun(
    flow: Flow,
    message: Record<string, unknown>,
    sender: FlowSender,
    resolveLid?: LidResolver,
  ): Promise<void> {
    const start = findStartNode(flow.definition);
    if (!start) return;
    const body = typeof message.body === 'string' ? message.body : '';
    const state: FlowRunState = {
      variables: {},
      lastMessage: body,
      message,
      lastPollChoice: extractPollChoice(message),
      senderName: sender.senderName ?? sender.senderPhone,
      senderPhone: sender.senderPhone,
      chatId: sender.chatId,
    };
    if (state.lastPollChoice) state.variables.pollChoice = state.lastPollChoice;
    const outcome = await runFlow(flow.definition, start.id, state, this.port(flow, sender), { resolveLid });
    await this.persistOutcome(flow, sender, state, outcome, null);
    this.logger.log('Flow run started', { flowId: flow.id, sessionId: flow.sessionId, status: outcome.status });
  }

  // ── State consumption ──────────────────────────────────────────────────────

  /**
   * Consume one inbound message for an in-flight flow run. Returns false only when the
   * flow vanished (deleted/disabled mid-run): state is cleared and the caller falls
   * through to triggers. Exit keywords end the run; a waiting run captures the message
   * as its reply; a delayed run records it and keeps waiting; a run parked on a failed
   * send retries that node.
   */
  async handleStateMessage(
    state: ConversationState,
    message: Record<string, unknown>,
    sender: FlowSender,
    resolveLid?: LidResolver,
  ): Promise<boolean> {
    try {
      const flow = await this.flowRepository.findOne({ where: { id: state.refId } });
      if (!flow || !flow.enabled) {
        await this.conversationState.clearById(state.id);
        return false;
      }
      const context = state.context as FlowContext;
      const body = typeof message.body === 'string' ? message.body : '';

      if (flow.exitKeywords.includes(normalizeText(body))) {
        if (flow.exitMessage) {
          await this.sendText(flow.sessionId, context.chatId, flow.exitMessage);
        }
        await this.conversationState.clearById(state.id);
        this.logger.log('Flow exited by keyword', { flowId: flow.id });
        return true;
      }

      const pollChoice = extractPollChoice(message);
      const runState: FlowRunState = {
        variables: { ...context.variables },
        lastMessage: body,
        message,
        lastPollChoice: pollChoice ?? context.lastPollChoice,
        senderName: sender.senderName ?? context.senderName ?? sender.senderPhone,
        senderPhone: sender.senderPhone,
        chatId: context.chatId,
      };
      if (pollChoice) runState.variables.pollChoice = pollChoice;

      if (context.waitingFor === 'reply') {
        const waitNode = flow.definition.nodes.find(node => node.id === context.currentNodeId);
        if (!waitNode || waitNode.type !== 'wait_reply') {
          await this.conversationState.clearById(state.id);
          return false;
        }
        const variable = nodeData<WaitReplyNodeData>(waitNode).variable;
        runState.variables[variable] = body.trim().slice(0, MAX_CAPTURED_REPLY_LENGTH);
        const resumeNodeId = outgoingEdge(flow.definition, waitNode.id, 'default')?.target;
        if (!resumeNodeId) {
          await this.conversationState.clearById(state.id);
          return true;
        }
        const outcome = await runFlow(flow.definition, resumeNodeId, runState, this.port(flow, sender), {
          resolveLid,
        });
        await this.persistOutcome(flow, sender, runState, outcome, state);
        return true;
      }

      if (context.resumeAt) {
        // Delayed: record the message (conditions/forwards after the delay read it) and
        // keep waiting for the scheduler resume.
        await this.conversationState.progress(state, {
          context: {
            ...context,
            variables: runState.variables,
            lastMessage: body,
            lastPollChoice: runState.lastPollChoice,
            senderName: sender.senderName ?? context.senderName,
          },
        });
        return true;
      }

      // Parked on a failed send: retry that node with the fresh message as context.
      const outcome = await runFlow(flow.definition, context.currentNodeId, runState, this.port(flow, sender), {
        resolveLid,
      });
      await this.persistOutcome(flow, sender, runState, outcome, state);
      return true;
    } catch (error) {
      this.logger.warn('Flow state handling failed; falling through to triggers', {
        stateId: state.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  // ── Scheduler resumes ──────────────────────────────────────────────────────

  /**
   * Resume every flow state whose wait deadline or delay has elapsed. Each state is
   * re-read before resuming so a reply that landed after the scan wins over the
   * timeout. Returns how many states were resumed.
   */
  async processDue(now: Date = new Date()): Promise<number> {
    let resumed = 0;
    const states = await this.conversationState.listByKind('flow');
    for (const scanned of states) {
      try {
        const context = scanned.context as FlowContext;
        const waitDue =
          context.waitingFor === 'reply' &&
          context.waitDeadlineAt !== null &&
          Date.parse(context.waitDeadlineAt) <= now.getTime();
        const delayDue = context.resumeAt !== null && Date.parse(context.resumeAt) <= now.getTime();
        if (!waitDue && !delayDue) continue;

        const state = await this.conversationState.getActive(scanned.sessionId, scanned.senderPhone, now);
        if (!state || state.id !== scanned.id) continue;
        const fresh = state.context as FlowContext;
        const stillWaitDue =
          fresh.waitingFor === 'reply' &&
          fresh.waitDeadlineAt !== null &&
          Date.parse(fresh.waitDeadlineAt) <= now.getTime();
        const stillDelayDue = fresh.resumeAt !== null && Date.parse(fresh.resumeAt) <= now.getTime();
        if (!stillWaitDue && !stillDelayDue) continue;

        const flow = await this.flowRepository.findOne({ where: { id: state.refId } });
        if (!flow || !flow.enabled) {
          await this.conversationState.clearById(state.id);
          continue;
        }
        const sender: FlowSender = {
          chatId: fresh.chatId,
          senderPhone: state.senderPhone,
          senderName: fresh.senderName ?? null,
        };
        const runState: FlowRunState = {
          variables: { ...fresh.variables },
          lastMessage: fresh.lastMessage,
          message: stateMessageRecord({
            chatId: fresh.chatId,
            senderPhone: state.senderPhone,
            lastMessage: fresh.lastMessage,
          }),
          lastPollChoice: fresh.lastPollChoice,
          senderName: fresh.senderName ?? state.senderPhone,
          senderPhone: state.senderPhone,
          chatId: fresh.chatId,
        };

        let resumeNodeId: string | undefined;
        if (stillWaitDue) {
          resumeNodeId = outgoingEdge(flow.definition, fresh.currentNodeId, 'timeout')?.target;
          if (!resumeNodeId) {
            await this.conversationState.clearById(state.id);
            this.logger.log('Flow wait timed out with no timeout branch; run ended', { flowId: flow.id });
            resumed++;
            continue;
          }
        } else {
          resumeNodeId = fresh.resumeNodeId ?? undefined;
          if (!resumeNodeId) {
            await this.conversationState.clearById(state.id);
            continue;
          }
        }
        const outcome = await runFlow(flow.definition, resumeNodeId, runState, this.port(flow, sender));
        await this.persistOutcome(flow, sender, runState, outcome, state, now);
        resumed++;
      } catch (error) {
        this.logger.warn('Flow due-resume failed for one state', {
          stateId: scanned.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return resumed;
  }

  // ── Outcome persistence ────────────────────────────────────────────────────

  private async persistOutcome(
    flow: Flow,
    sender: FlowSender,
    runState: FlowRunState,
    outcome: FlowRunOutcome,
    existing: ConversationState | null,
    now: Date = new Date(),
  ): Promise<void> {
    const base: FlowContext = {
      chatId: sender.chatId,
      senderName: sender.senderName ?? undefined,
      currentNodeId: '',
      variables: outcome.variables,
      waitingFor: null,
      waitDeadlineAt: null,
      resumeAt: null,
      resumeNodeId: null,
      lastMessage: runState.lastMessage,
      lastPollChoice: runState.lastPollChoice,
      steps: (existing ? (existing.context as FlowContext).steps : 0) + outcome.steps.length,
    };

    const save = async (context: FlowContext, expiresAt?: Date): Promise<void> => {
      if (existing) {
        await this.conversationState.progress(existing, { context, expiresAt }, now);
      } else {
        await this.conversationState.start(
          flow.sessionId,
          sender.senderPhone,
          'flow',
          flow.id,
          context,
          now,
          expiresAt,
        );
      }
    };
    const expiryFor = (deadline: Date | null): Date | undefined => {
      if (!deadline) return undefined;
      const ttlExpiry = now.getTime() + FLOW_TTL_MS;
      return deadline.getTime() + 60_000 > ttlExpiry ? new Date(deadline.getTime() + 60_000) : undefined;
    };

    switch (outcome.status) {
      case 'waiting': {
        const deadline = outcome.timeoutMinutes ? new Date(now.getTime() + outcome.timeoutMinutes * 60_000) : null;
        await save(
          {
            ...base,
            currentNodeId: outcome.waitNodeId,
            waitingFor: 'reply',
            waitDeadlineAt: deadline?.toISOString() ?? null,
          },
          expiryFor(deadline),
        );
        break;
      }
      case 'delayed': {
        const resumeAt = new Date(now.getTime() + outcome.delaySeconds * 1000);
        await save(
          {
            ...base,
            currentNodeId: outcome.resumeNodeId,
            resumeAt: resumeAt.toISOString(),
            resumeNodeId: outcome.resumeNodeId,
          },
          expiryFor(resumeAt),
        );
        break;
      }
      case 'send_failed': {
        await save({ ...base, currentNodeId: outcome.nodeId });
        break;
      }
      case 'loop_guard': {
        this.logger.warn('Flow run stopped by the step guard', { flowId: flow.id, nodeId: outcome.nodeId });
        if (existing) await this.conversationState.clearById(existing.id);
        break;
      }
      case 'submission': {
        // The submission start already replaced the state row; nothing to persist.
        break;
      }
      case 'completed': {
        if (existing) await this.conversationState.clearById(existing.id);
        break;
      }
    }
  }

  // ── Live port ──────────────────────────────────────────────────────────────

  private port(flow: Flow, sender: FlowSender): FlowPort {
    return {
      sendText: text => this.sendText(flow.sessionId, sender.chatId, text),
      sendPoll: async (name, options, allowMultipleAnswers) => {
        try {
          const messageService = this.resolveMessageService();
          if (!messageService) return false;
          await messageService.sendPoll(flow.sessionId, {
            chatId: sender.chatId,
            name,
            options,
            allowMultipleAnswers,
          });
          return true;
        } catch (error) {
          this.logger.warn('Flow poll send failed', {
            flowId: flow.id,
            error: error instanceof Error ? error.message : String(error),
          });
          return false;
        }
      },
      forward: async (data: ForwardNodeData, summary: string) => {
        const recipients = [...(data.recipients ?? [])];
        if (data.rotatorPoolId) {
          try {
            const pick = await this.rotatorService.pickNext(data.rotatorPoolId);
            if (pick && !recipients.includes(pick)) recipients.push(pick);
          } catch (error) {
            this.logger.warn('Flow forward rotator pick failed', {
              flowId: flow.id,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        for (const phone of recipients) {
          await this.sendText(flow.sessionId, `${phone}@c.us`, summary);
        }
      },
      aiReply: async (question, variables) => {
        const extraContext = Object.entries(variables)
          .map(([key, value]) => `${key}: ${value}`)
          .join('\n');
        const result = await this.aiReplyService.answer({
          ownerId: flow.ownerId,
          sessionId: flow.sessionId,
          chatId: sender.chatId,
          question,
          senderName: sender.senderName,
          senderPhone: sender.senderPhone,
          extraContext: extraContext || undefined,
        });
        return result.answer;
      },
      startSubmission: formId =>
        this.submissionService.startById(formId, flow.sessionId, {
          senderPhone: sender.senderPhone,
          senderName: sender.senderName,
          chatId: sender.chatId,
        }),
    };
  }

  private async sendText(sessionId: string, chatId: string, text: string): Promise<boolean> {
    try {
      const messageService = this.resolveMessageService();
      if (!messageService) return false;
      await messageService.sendText(sessionId, { chatId, text });
      return true;
    } catch (error) {
      this.logger.warn('Flow message send failed', {
        sessionId,
        chatId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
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
        this.logger.warn('MessageService is not resolvable; flow sends are disabled', {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    }
    return this.messageService;
  }
}
