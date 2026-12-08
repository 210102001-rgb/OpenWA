import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

export type ConversationKind = 'chaining' | 'submission' | 'flow';

/** Context carried by a chaining (menu) conversation. */
export interface ChainingContext {
  /** Chat the menu replies go to (the group JID for group messages). */
  chatId: string;
  /** The keyword-matched rule that opened the menu; `home` returns here. */
  rootRuleId: string;
  /** The rule whose menu is currently on screen. */
  currentRuleId: string;
  senderName?: string;
}

/** One answered submission question, kept in question order. */
export interface SubmissionAnswer {
  question: string;
  answer: string;
}

/** Context carried by a submission (form) conversation. */
export interface SubmissionContext {
  chatId: string;
  senderName?: string;
  answers: SubmissionAnswer[];
}

/** Context carried by a flow (visual automation) conversation. */
export interface FlowContext {
  chatId: string;
  senderName?: string;
  /** Node the run is parked on (a wait_reply node while waiting, else the last executed node). */
  currentNodeId: string;
  /** Flow variables captured by wait_reply / set_variable / ai_reply nodes. */
  variables: Record<string, string>;
  /** 'reply' while parked on a wait_reply node; null otherwise. */
  waitingFor: 'reply' | null;
  /** ISO deadline for the current wait_reply (null = wait indefinitely until state expiry). */
  waitDeadlineAt: string | null;
  /** ISO instant a delay node resumes at; null when not delayed. */
  resumeAt: string | null;
  /** Node to continue from when a delay elapses. */
  resumeNodeId: string | null;
  /** Body of the last inbound message this run consumed (condition/forward/ai nodes read it). */
  lastMessage: string;
  /** Last poll choice seen for this chat, when the inbound payload carried one. */
  lastPollChoice: string | null;
  /** Steps executed across this run's segments (observability; the per-segment guard is separate). */
  steps: number;
}

export type ConversationContext = ChainingContext | SubmissionContext | FlowContext;

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * One in-flight multi-step conversation (a chaining menu or a submission form) for one
 * sender on one session. The (sessionId, senderPhone) pair is unique: a sender can only
 * be inside one flow at a time, and starting a new flow replaces the old state. States
 * expire after a kind-specific inactivity TTL (see ConversationStateService); an expired
 * row is treated as absent and deleted lazily on next contact.
 */
@Index('UQ_conversation_states_session_sender', ['sessionId', 'senderPhone'], { unique: true })
@Index('IDX_conversation_states_expires', ['expiresAt'])
@Entity('conversation_states')
export class ConversationState {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  sessionId!: string;

  /** Sender phone digits (LID senders resolved to their phone when the mapping is known). */
  @Column({ type: 'varchar', length: 32 })
  senderPhone!: string;

  @Column({ type: 'varchar', length: 16 })
  kind!: ConversationKind;

  /** Automation rule id for chaining, submission form id for submission. */
  @Column({ type: 'varchar', length: 36 })
  refId!: string;

  /** Submission: index of the question awaiting an answer. Chaining: unused (0). */
  @Column({ type: 'int', default: 0 })
  stepIndex!: number;

  @Column({ type: 'simple-json' })
  context!: ConversationContext;

  @Column({ type: 'datetime' })
  expiresAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
