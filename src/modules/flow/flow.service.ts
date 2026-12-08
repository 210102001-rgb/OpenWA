import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { ActorContext } from '../auth/actor-context';
import { Session } from '../session/entities/session.entity';
import { ConversationStateService } from '../conversation/conversation-state.service';
import { normalizeText } from '../conversation/sender-identity';
import { RotatorService } from '../rotator/rotator.service';
import { SubmissionForm } from '../submission/entities/submission-form.entity';
import { AiReplyService } from '../ai/ai-reply.service';
import { FLOW_DEFAULT_EXIT_KEYWORDS, Flow } from './entities/flow.entity';
import { validateFlowDefinition } from './flow-validation';
import { FlowPort, FlowRunState, FlowStepLog, runFlow, stateMessageRecord } from './flow-engine';
import { FlowDefinition, StartNodeData, findStartNode, nodeData, outgoingEdge } from './flow-types';
import { evaluateFilters } from '../webhook/filters/filter-evaluator';
import { CreateFlowDto, SimulateFlowDto, UpdateFlowDto } from './dto/flow.dto';

/** Per-session flow cap, mirroring the automation rule / submission form caps. */
export const FLOW_MAX_PER_SESSION = 32;
export const FLOW_MAX_EXIT_KEYWORDS = 20;
/** Total engine steps one simulation may execute across all its segments. */
export const FLOW_SIMULATION_MAX_STEPS = 500;

export interface FlowSimulationResult {
  status: 'completed' | 'waiting' | 'not_triggered' | 'loop_guard' | 'submission';
  steps: FlowStepLog[];
  variables: Record<string, string>;
  waitingNodeId?: string;
}

/**
 * Flow CRUD (owner-scoped, session-fenced — the submission pattern) plus the dry-run
 * simulator. Writes validate the definition as a whole and check cross-resource
 * references (rotator pools owned by the caller, submission forms in the same session
 * owned by the caller) as 400s: the flow write is what is invalid.
 */
@Injectable()
export class FlowService {
  private readonly logger = createLogger('FlowService');

  constructor(
    @InjectRepository(Flow, 'main')
    private readonly flowRepository: Repository<Flow>,
    @InjectRepository(Session, 'data')
    private readonly sessionRepository: Repository<Session>,
    @InjectRepository(SubmissionForm, 'main')
    private readonly formRepository: Repository<SubmissionForm>,
    private readonly conversationState: ConversationStateService,
    private readonly rotatorService: RotatorService,
    private readonly aiReplyService: AiReplyService,
  ) {}

  private ownerScope(actor: ActorContext): { ownerId?: string } {
    return actor.isAdmin ? {} : { ownerId: actor.ownerId };
  }

  private sessionFence(actor: ActorContext): string[] | null {
    return actor.allowedSessions && actor.allowedSessions.length > 0 ? actor.allowedSessions : null;
  }

  /** Session must exist (400) and sit inside the caller's session fence (403). */
  private async assertSessionUsable(actor: ActorContext, sessionId: string): Promise<void> {
    const session = await this.sessionRepository.findOne({ where: { id: sessionId }, select: { id: true } });
    if (!session) {
      throw new BadRequestException(`Session '${sessionId}' not found`);
    }
    const fence = this.sessionFence(actor);
    if (fence && !fence.includes(sessionId)) {
      throw new ForbiddenException(`Session '${sessionId}' is not accessible with this API key`);
    }
  }

  /** Owner-scoped + session-fenced lookup; every miss is the same 404. */
  private async visibleFlow(actor: ActorContext, id: string): Promise<Flow> {
    const flow = await this.flowRepository.findOne({ where: { id, ...this.ownerScope(actor) } });
    const fence = this.sessionFence(actor);
    if (!flow || (fence && !fence.includes(flow.sessionId))) {
      throw new NotFoundException(`Flow ${id} not found`);
    }
    return flow;
  }

  // ── Validation ─────────────────────────────────────────────────────────────

  private validateExitKeywords(keywords: string[] | undefined): string[] {
    if (keywords === undefined) return [...FLOW_DEFAULT_EXIT_KEYWORDS];
    if (keywords.length > FLOW_MAX_EXIT_KEYWORDS) {
      throw new BadRequestException(`exitKeywords may contain at most ${FLOW_MAX_EXIT_KEYWORDS} entries`);
    }
    const normalized: string[] = [];
    for (const keyword of keywords) {
      const word = normalizeText(keyword);
      if (!word) throw new BadRequestException('exitKeywords entries must not be empty');
      if (word.length > 50) throw new BadRequestException('exitKeywords entries may hold at most 50 chars');
      if (!normalized.includes(word)) normalized.push(word);
    }
    return normalized;
  }

  private async validateDefinition(actor: ActorContext, sessionId: string, raw: unknown): Promise<FlowDefinition> {
    let definition: FlowDefinition;
    try {
      definition = validateFlowDefinition(raw);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
    for (const node of definition.nodes) {
      if (node.type === 'forward') {
        const poolId = nodeData<{ rotatorPoolId?: string }>(node).rotatorPoolId;
        if (poolId) {
          try {
            await this.rotatorService.findOne(actor, poolId);
          } catch (error) {
            if (error instanceof NotFoundException) {
              throw new BadRequestException(`node '${node.id}': rotatorPoolId '${poolId}' not found for this owner`);
            }
            throw error;
          }
        }
      }
      if (node.type === 'start_submission') {
        const formId = nodeData<{ formId: string }>(node).formId;
        const form = await this.formRepository.findOne({
          where: { id: formId, sessionId, ...this.ownerScope(actor) },
          select: { id: true },
        });
        if (!form) {
          throw new BadRequestException(
            `node '${node.id}': start_submission formId '${formId}' not found in this session`,
          );
        }
      }
    }
    return definition;
  }

  // ── CRUD ───────────────────────────────────────────────────────────────────

  async list(actor: ActorContext, sessionId?: string): Promise<Flow[]> {
    const fence = this.sessionFence(actor);
    const where: Record<string, unknown> = { ...this.ownerScope(actor) };
    if (sessionId) {
      where.sessionId = sessionId;
      if (fence && !fence.includes(sessionId)) return [];
    } else if (fence) {
      where.sessionId = In(fence);
    }
    return this.flowRepository.find({ where, order: { priority: 'ASC', createdAt: 'ASC', id: 'ASC' } });
  }

  async create(actor: ActorContext, dto: CreateFlowDto): Promise<Flow> {
    await this.assertSessionUsable(actor, dto.sessionId);
    const existing = await this.flowRepository.count({ where: { sessionId: dto.sessionId } });
    if (existing >= FLOW_MAX_PER_SESSION) {
      throw new BadRequestException(
        `Flow limit reached for this session (${existing}/${FLOW_MAX_PER_SESSION}); delete one before adding another`,
      );
    }
    const flow = this.flowRepository.create({
      ownerId: actor.ownerId,
      sessionId: dto.sessionId,
      name: dto.name.trim(),
      enabled: dto.enabled ?? true,
      priority: dto.priority ?? 0,
      exitKeywords: this.validateExitKeywords(dto.exitKeywords),
      exitMessage: dto.exitMessage?.trim() || null,
      definition: await this.validateDefinition(actor, dto.sessionId, dto.definition),
    });
    const saved = await this.flowRepository.save(flow);
    this.logger.log('Flow created', { flowId: saved.id, sessionId: saved.sessionId });
    return saved;
  }

  async findOne(actor: ActorContext, id: string): Promise<Flow> {
    return this.visibleFlow(actor, id);
  }

  async update(actor: ActorContext, id: string, dto: UpdateFlowDto): Promise<Flow> {
    const flow = await this.visibleFlow(actor, id);
    if (dto.sessionId !== undefined && dto.sessionId !== flow.sessionId) {
      await this.assertSessionUsable(actor, dto.sessionId);
      flow.sessionId = dto.sessionId;
    }
    if (dto.name !== undefined) flow.name = dto.name.trim();
    if (dto.enabled !== undefined) flow.enabled = dto.enabled;
    if (dto.priority !== undefined) flow.priority = dto.priority;
    if (dto.exitKeywords !== undefined) flow.exitKeywords = this.validateExitKeywords(dto.exitKeywords);
    if (dto.exitMessage !== undefined) flow.exitMessage = dto.exitMessage?.trim() || null;
    if (dto.definition !== undefined) {
      flow.definition = await this.validateDefinition(actor, flow.sessionId, dto.definition);
    } else if (dto.sessionId !== undefined) {
      // A session move re-checks the stored definition's references against the new session.
      flow.definition = await this.validateDefinition(actor, flow.sessionId, flow.definition);
    }
    return this.flowRepository.save(flow);
  }

  async remove(actor: ActorContext, id: string): Promise<void> {
    const flow = await this.visibleFlow(actor, id);
    await this.conversationState.clearByRef('flow', flow.id);
    await this.flowRepository.remove(flow);
    this.logger.log('Flow deleted', { flowId: flow.id });
  }

  // ── Simulation ─────────────────────────────────────────────────────────────

  /**
   * Dry-run a flow against pretend user messages. Nothing is sent to WhatsApp and no
   * real conversation state is touched: sends are recorded into the transcript, waits
   * consume the next pretend message, delays are noted and skipped over, and ai_reply
   * runs the real AI pipeline in test mode (usage-logged with isTest=true, no forward).
   * The first message must match the start trigger or the result is 'not_triggered'.
   */
  async simulate(actor: ActorContext, id: string, dto: SimulateFlowDto): Promise<FlowSimulationResult> {
    const flow = await this.visibleFlow(actor, id);
    const senderName = dto.senderName?.trim() || 'Pengguna Uji';
    const senderPhone = (dto.senderPhone ?? '628000000000').replace(/\D/g, '') || '628000000000';
    const chatId = `${senderPhone}@c.us`;
    const definition = flow.definition;
    const start = findStartNode(definition);
    if (!start) return { status: 'not_triggered', steps: [], variables: {} };

    const messages = [...dto.messages];
    const first = messages[0];
    const firstRecord = stateMessageRecord({ chatId, senderPhone, lastMessage: first?.text ?? '' });
    const startData = nodeData<StartNodeData>(start);
    const triggered =
      startData.anyMessage === true || evaluateFilters(startData.filters, 'message.received', firstRecord);
    if (!triggered) return { status: 'not_triggered', steps: [], variables: {} };

    const steps: FlowStepLog[] = [];
    const state: FlowRunState = {
      variables: {},
      lastMessage: first.text,
      message: firstRecord,
      lastPollChoice: first.pollChoice ?? null,
      senderName,
      senderPhone,
      chatId,
    };
    if (state.lastPollChoice) state.variables.pollChoice = state.lastPollChoice;
    messages.shift();

    const port: FlowPort = {
      sendText: () => Promise.resolve(true),
      sendPoll: () => Promise.resolve(true),
      forward: () => Promise.resolve(),
      aiReply: async (question, variables) => {
        const extraContext = Object.entries(variables)
          .map(([key, value]) => `${key}: ${value}`)
          .join('\n');
        const result = await this.aiReplyService.answer({
          ownerId: flow.ownerId,
          question,
          history: [],
          extraContext: extraContext || undefined,
          isTest: true,
        });
        return result.answer;
      },
      startSubmission: () => Promise.resolve(true),
    };

    let resumeNodeId: string | undefined = start.id;
    let totalSteps = 0;
    while (resumeNodeId) {
      const outcome = await runFlow(definition, resumeNodeId, state, port);
      steps.push(...outcome.steps);
      totalSteps += outcome.steps.length;
      state.variables = outcome.variables;
      if (totalSteps > FLOW_SIMULATION_MAX_STEPS || outcome.status === 'loop_guard') {
        return { status: 'loop_guard', steps, variables: state.variables };
      }
      switch (outcome.status) {
        case 'completed':
          return { status: 'completed', steps, variables: state.variables };
        case 'submission':
          return { status: 'submission', steps, variables: state.variables };
        case 'send_failed':
          // The recording port never fails a send; treat defensively as completed.
          return { status: 'completed', steps, variables: state.variables };
        case 'delayed':
          resumeNodeId = outcome.resumeNodeId;
          break;
        case 'waiting': {
          const nextMessage = messages.shift();
          if (!nextMessage) {
            return { status: 'waiting', steps, variables: state.variables, waitingNodeId: outcome.waitNodeId };
          }
          if (flow.exitKeywords.includes(normalizeText(nextMessage.text))) {
            steps.push({
              nodeId: outcome.waitNodeId,
              type: 'wait_reply',
              action: 'exit_keyword',
              detail: `Run ended by exit keyword '${normalizeText(nextMessage.text)}'`,
            });
            return { status: 'completed', steps, variables: state.variables };
          }
          const waitNode = definition.nodes.find(node => node.id === outcome.waitNodeId);
          const variable = waitNode ? nodeData<{ variable: string }>(waitNode).variable : 'reply';
          state.variables[variable] = nextMessage.text.trim().slice(0, 4096);
          state.lastMessage = nextMessage.text;
          state.message = stateMessageRecord({ chatId, senderPhone, lastMessage: nextMessage.text });
          if (nextMessage.pollChoice) {
            state.lastPollChoice = nextMessage.pollChoice;
            state.variables.pollChoice = nextMessage.pollChoice;
          }
          steps.push({
            nodeId: outcome.waitNodeId,
            type: 'wait_reply',
            action: 'reply_received',
            detail: `{${variable}} = ${state.variables[variable]}`,
          });
          resumeNodeId = outgoingEdge(definition, outcome.waitNodeId, 'default')?.target;
          if (!resumeNodeId) return { status: 'completed', steps, variables: state.variables };
          break;
        }
      }
    }
    return { status: 'completed', steps, variables: state.variables };
  }
}
