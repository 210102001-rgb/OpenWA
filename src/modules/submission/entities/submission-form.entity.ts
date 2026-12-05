import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

export type SubmissionMatchLogic = 'exact' | 'contains';

export interface SubmissionQuestion {
  text: string;
  type: 'text' | 'choice';
  /** Choice questions only: 2–12 options, answered by number or label. */
  choices?: string[];
}

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * A Fonnte-style Submission form: a keyword-triggered chain of questions asked over
 * WhatsApp. Answers are collected into SubmissionResponse rows, optionally forwarded to
 * admin numbers, POSTed to a webhook, and saved into a phonebook group. Owner-scoped like
 * the phonebook; the session fence additionally restricts session-scoped keys to their
 * own sessions (enforced in SubmissionService).
 */
@Index('IDX_submission_forms_session', ['sessionId', 'enabled'])
@Index('IDX_submission_forms_owner', ['ownerId'])
@Entity('submission_forms')
export class SubmissionForm {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  /** Session (device) the form listens on. Plain varchar: sessions live on the data connection. */
  @Column({ type: 'varchar', length: 36 })
  sessionId!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  /** Trigger keyword, matched case-insensitively per `matchLogic`. */
  @Column({ type: 'varchar', length: 100 })
  keyword!: string;

  @Column({ type: 'varchar', length: 16, default: 'exact' })
  matchLogic!: SubmissionMatchLogic;

  /** Sent when the form starts, before question 1. Supports {name}/{sender}. */
  @Column({ type: 'text' })
  opening!: string;

  @Column({ type: 'simple-json' })
  questions!: SubmissionQuestion[];

  /** Sent after the last answer. Supports {name}/{sender}. */
  @Column({ type: 'text' })
  closing!: string;

  /** Sent when the sender cancels mid-form. */
  @Column({ type: 'text' })
  cancelMessage!: string;

  /** Word that cancels an in-flight form (case-insensitive exact match). */
  @Column({ type: 'varchar', length: 50, default: 'batal' })
  cancelKeyword!: string;

  /** Normalized phone digits notified with a summary on completion. */
  @Column({ type: 'simple-json' })
  adminNumbers!: string[];

  /** Optional completion webhook (http/https; delivered through the SSRF guard). */
  @Column({ type: 'varchar', length: 2048, nullable: true })
  webhookUrl!: string | null;

  /** Optional phonebook group the respondent is upserted into on completion. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  saveToGroupId!: string | null;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
