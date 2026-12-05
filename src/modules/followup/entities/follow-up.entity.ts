import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

export type FollowUpStatus = 'pending' | 'sent' | 'failed' | 'cancelled';
export type FollowUpSource = 'standalone' | 'send';

export interface FollowUpTargets {
  /** Normalized phone digits snapshot (standalone phones, or a send's resolved recipients). */
  phones?: string[];
  /** Phonebook group resolved at send time (standalone only). */
  groupId?: string;
}

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * A Fonnte-style Follow Up: one delayed message to a set of recipients, sent once when
 * due. Created standalone (dueAt = createdAt + delay) or attached to a unified send
 * (dueAt = the send's scheduledAt, or dispatch time, + delay; targets snapshot that
 * batch's recipients). Execution goes through BulkMessageService, so pacing, moderation
 * and per-item failure handling match ordinary sends; a dead session at due time lands
 * the follow-up in `failed`, never in a retry loop.
 */
@Index('IDX_follow_ups_due', ['status', 'dueAt'])
@Index('IDX_follow_ups_owner', ['ownerId'])
@Entity('follow_ups')
export class FollowUp {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @Column({ type: 'varchar', length: 36 })
  sessionId!: string;

  @Column({ type: 'simple-json' })
  targets!: FollowUpTargets;

  /** Message text; {name}/{var1}… substitute per recipient from the phonebook. */
  @Column({ type: 'text' })
  message!: string;

  @Column({ type: 'int' })
  delayMinutes!: number;

  @Column({ type: 'datetime' })
  dueAt!: Date;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status!: FollowUpStatus;

  /** Bulk batch created when the follow-up sent. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  batchId!: string | null;

  @Column({ type: 'varchar', length: 16, default: 'standalone' })
  source!: FollowUpSource;

  @Column({ type: 'datetime', nullable: true })
  sentAt!: Date | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
