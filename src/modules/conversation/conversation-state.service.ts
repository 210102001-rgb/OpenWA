import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConversationContext, ConversationKind, ConversationState } from './entities/conversation-state.entity';

/** Inactivity window for a chaining menu before the conversation is forgotten. */
export const CHAINING_TTL_MS = 30 * 60 * 1000;
/** Inactivity window for a submission form (forms take longer to fill than menus). */
export const SUBMISSION_TTL_MS = 60 * 60 * 1000;
/** Inactivity window for a flow run (a flow may wait on a reply for hours). */
export const FLOW_TTL_MS = 24 * 60 * 60 * 1000;

export function ttlForKind(kind: ConversationKind): number {
  if (kind === 'submission') return SUBMISSION_TTL_MS;
  if (kind === 'flow') return FLOW_TTL_MS;
  return CHAINING_TTL_MS;
}

/**
 * Persistence for in-flight conversations (chaining menus, submission forms). One row per
 * (sessionId, senderPhone); starting a flow replaces whatever was there. Expiry is lazy:
 * `getActive` deletes and ignores a stale row instead of running a sweeper, so a forgotten
 * conversation can never resurrect — the sender's next message simply starts fresh.
 */
@Injectable()
export class ConversationStateService {
  constructor(
    @InjectRepository(ConversationState, 'main')
    private readonly stateRepository: Repository<ConversationState>,
  ) {}

  /** The live state for this sender, or null when absent/expired (expired rows are deleted). */
  async getActive(sessionId: string, senderPhone: string, now: Date = new Date()): Promise<ConversationState | null> {
    const state = await this.stateRepository.findOne({ where: { sessionId, senderPhone } });
    if (!state) return null;
    if (state.expiresAt.getTime() <= now.getTime()) {
      await this.stateRepository.delete(state.id);
      return null;
    }
    return state;
  }

  /**
   * Start (or replace) a conversation for this sender. `expiresAtOverride` lets a flow
   * parked on a multi-day wait outlive the plain inactivity TTL (see progress()).
   */
  async start(
    sessionId: string,
    senderPhone: string,
    kind: ConversationKind,
    refId: string,
    context: ConversationContext,
    now: Date = new Date(),
    expiresAtOverride?: Date,
  ): Promise<ConversationState> {
    const expiresAt = expiresAtOverride ?? new Date(now.getTime() + ttlForKind(kind));
    const existing = await this.stateRepository.findOne({ where: { sessionId, senderPhone } });
    if (existing) {
      existing.kind = kind;
      existing.refId = refId;
      existing.stepIndex = 0;
      existing.context = context;
      existing.expiresAt = expiresAt;
      return this.stateRepository.save(existing);
    }
    return this.stateRepository.save(
      this.stateRepository.create({ sessionId, senderPhone, kind, refId, stepIndex: 0, context, expiresAt }),
    );
  }

  /**
   * Persist progress (step/context) and push the expiry out by the kind's TTL. A flow
   * parked on a long wait/delay passes an explicit `expiresAt` so the state outlives its
   * own deadline instead of expiring at the plain inactivity TTL.
   */
  async progress(
    state: ConversationState,
    patch: { stepIndex?: number; context?: ConversationContext; expiresAt?: Date },
    now: Date = new Date(),
  ): Promise<ConversationState> {
    if (patch.stepIndex !== undefined) state.stepIndex = patch.stepIndex;
    if (patch.context !== undefined) state.context = patch.context;
    state.expiresAt = patch.expiresAt ?? new Date(now.getTime() + ttlForKind(state.kind));
    return this.stateRepository.save(state);
  }

  /** Every live state of one kind (the flow scheduler scans these for due waits/delays). */
  async listByKind(kind: ConversationKind): Promise<ConversationState[]> {
    return this.stateRepository.find({ where: { kind }, order: { expiresAt: 'ASC', id: 'ASC' } });
  }

  async clear(sessionId: string, senderPhone: string): Promise<void> {
    await this.stateRepository.delete({ sessionId, senderPhone });
  }

  async clearById(id: string): Promise<void> {
    await this.stateRepository.delete(id);
  }

  /** Drop every in-flight conversation pointing at one rule/form (e.g. after its deletion). */
  async clearByRef(kind: ConversationKind, refId: string): Promise<void> {
    await this.stateRepository.delete({ kind, refId });
  }
}
