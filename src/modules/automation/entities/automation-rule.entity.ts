import {
  Entity,
  Column,
  Index,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Session } from '../../session/entities/session.entity';
import { jsonColumnType } from '../../../common/utils/column-types';
import { WebhookFilters } from '../../webhook/filters/filter-types';
import { ChainingConfig } from '../chaining-menu';

/** How a matched rule answers: a text reply (optionally via a quick reply) or a poll. */
export type AutomationResponseType = 'text' | 'poll';

/**
 * A single-message autoreply rule: when an inbound message matches `conditions`, the gateway answers
 * the chat through the ordinary send path (send pacing and plugin vetoes included) — with `replyText`
 * (or the quick reply it references), or with a poll when `responseType` is 'poll'. After the reply,
 * the inbound message can be forwarded to fixed numbers and/or one rotator pick.
 *
 * `conditions` reuses the webhook filter shape (`message` family) verbatim — same JSON, same
 * validator, same evaluator — so a rule matches exactly what a filtered `message.received` webhook
 * would have fired for. Null/empty conditions match every inbound message.
 */
@Entity('automation_rules')
export class AutomationRule {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // varchar (not uuid) to match sessions.id, same reasoning as webhooks.sessionId; indexed because
  // the evaluation path loads a session's rules on every inbound message.
  @Index('IDX_automation_rules_sessionId')
  @Column({ type: 'varchar' })
  sessionId!: string;

  @ManyToOne(() => Session, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sessionId' })
  session!: Session;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  // Null/absent means "match every inbound message" — mirrors webhook filters' additive default.
  @Column({ type: jsonColumnType(), nullable: true })
  conditions!: WebhookFilters | null;

  // Kept NOT NULL for the pre-Fase-3 rows: poll rules and quick-reply-only rules store ''
  // here (the poll fields / quickReplyId carry the actual answer). A dangling quickReplyId
  // falls back to this text at send time, so keeping the last literal reply is load-bearing.
  @Column({ type: 'text' })
  replyText!: string;

  @Column({ type: 'varchar', length: 10, default: 'text' })
  responseType!: AutomationResponseType;

  /** Poll question (responseType 'poll'); supports {name}/{sender} like replyText. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  pollName!: string | null;

  /** Poll choices, 2–12 (responseType 'poll'); {name}/{sender} substituted per choice. */
  @Column({ type: jsonColumnType(), nullable: true })
  pollOptions!: string[] | null;

  @Column({ type: 'boolean', default: false })
  pollAllowMultipleAnswers!: boolean;

  /** Normalized phones the inbound message is forwarded to after the reply. Null = no forwarding. */
  @Column({ type: jsonColumnType(), nullable: true })
  forwardTo!: string[] | null;

  /** Rotator pool (main DB) drawn once per forward; validated against the writer's ownership. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  forwardRotatorId!: string | null;

  /** Quick reply (main DB, same session) supplying the reply text at send time. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  quickReplyId!: string | null;

  // Fonnte-style chaining menu carried by the reply: numbered choices and/or a yes/no
  // prompt. When set, the sender's next message is parsed as a menu pick (see
  // chaining-menu.ts) instead of a fresh keyword match. Null = plain single reply.
  @Column({ type: jsonColumnType(), nullable: true })
  chaining!: ChainingConfig | null;

  // Per-(rule, chat) quiet period: the same rule will not fire twice into the same chat within the
  // window. Together with the evaluator's freshness gate this rate-bounds (not: terminates) an
  // autoreply-vs-autoreply exchange. 0 disables it — knowingly.
  @Column({ type: 'int', default: 60 })
  cooldownSeconds!: number;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
