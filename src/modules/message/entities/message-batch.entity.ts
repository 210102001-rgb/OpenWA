import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Unique } from 'typeorm';
import { DateTransformer } from '../../../common/transformers/date.transformer';
import { jsonColumnType, dateColumnType } from '../../../common/utils/column-types';

export enum BatchStatus {
  PENDING = 'pending',
  SCHEDULED = 'scheduled',
  PROCESSING = 'processing',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  FAILED = 'failed',
}

export enum BatchMessageStatus {
  PENDING = 'pending',
  SENT = 'sent',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}

export interface BatchMessageResult {
  chatId: string;
  status: BatchMessageStatus;
  messageId?: string;
  error?: {
    code: string;
    message: string;
  };
  sentAt?: Date;
  /** Engine attempts spent on this recipient (durable-queue retries). Absent on pre-queue rows. */
  attempts?: number;
  /** Duration of the successful engine call (ms), when sent. */
  durationMs?: number;
}

export interface BatchProgress {
  total: number;
  sent: number;
  failed: number;
  pending: number;
  cancelled: number;
  /** Total engine attempts across all recipients (retries included). Absent on pre-queue rows. */
  attempts?: number;
}

@Entity('message_batches')
// Uniqueness is scoped to the session, not global: one session can't deny a batch id to another.
// Migration 1781800000000 carries the same constraint on existing databases.
@Unique('UQ_message_batches_session_id_batch_id', ['sessionId', 'batchId'])
export class MessageBatch {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'batch_id' })
  batchId!: string;

  @Column({ name: 'session_id' })
  sessionId!: string;

  @Column({ type: 'varchar', default: BatchStatus.PENDING })
  status!: BatchStatus;

  @Column({ type: jsonColumnType() })
  messages!: Array<{
    chatId: string;
    type: string;
    content: Record<string, unknown>;
    variables?: Record<string, string>;
  }>;

  @Column({ type: jsonColumnType(), nullable: true })
  options!: {
    delayBetweenMessages: number;
    randomizeDelay: boolean;
    stopOnError: boolean;
    minDelay?: number;
    maxDelay?: number;
    batchGapMs?: number;
    /** Lebar acak (ms) yang berlaku untuk batch INI. Diisi saat batch dibuat: hanya
     *  bawaan server (delay tidak dikirim pemanggil) yang memakai nilai env; batch dengan
     *  delay dari pemanggil tetap memakai acak lama 0-2000 ms. Baris lama tanpa kolom ini
     *  jatuh ke DEFAULT_JITTER_MAX_MS. */
    jitterMaxMs?: number;
    /** Fonnte-style "Typing": emit a typing presence before each item send. */
    simulateTyping?: boolean;
    /** Fonnte-style "Type Schedule: Split" window (minutes) mirrored from the column. */
    scheduleWindowMinutes?: number;
  };

  @Column({ type: jsonColumnType(), nullable: true })
  progress!: BatchProgress;

  @Column({ type: jsonColumnType(), nullable: true })
  results!: BatchMessageResult[];

  @Column({ name: 'current_index', default: 0 })
  currentIndex!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @Column({ name: 'started_at', type: dateColumnType(), nullable: true, transformer: DateTransformer })
  startedAt!: Date | null;

  /** When a SCHEDULED batch becomes due (Fonnte-style schedule). Null for immediate batches. */
  @Column({ name: 'schedule_at', type: dateColumnType(), nullable: true, transformer: DateTransformer })
  scheduleAt!: Date | null;

  /**
   * Fonnte-style "Type Schedule: Split" window in minutes: sends are spread across
   * [scheduleAt, scheduleAt + window]. 0/null = no spreading (normal pacing only).
   */
  @Column({ name: 'schedule_window_minutes', type: 'int', nullable: true })
  scheduleWindowMinutes!: number | null;

  @Column({ name: 'completed_at', type: dateColumnType(), nullable: true, transformer: DateTransformer })
  completedAt!: Date | null;

  /**
   * Why a batch was failed without running to completion (e.g. its session was deleted before
   * a restart-resume could continue it). Null for batches that ran normally.
   */
  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason!: string | null;

  /**
   * Durable-queue driver claim: the token of the process currently driving this batch, taken
   * with a conditional UPDATE (PENDING, or PROCESSING with a null/stale claim) so two
   * processes/ticks never drive the same batch at once. Refreshed on every progress save;
   * cleared at the terminal write. Null while unclaimed.
   */
  @Column({ name: 'claim_token', type: 'varchar', nullable: true })
  claimToken!: string | null;

  @Column({ name: 'claimed_at', type: dateColumnType(), nullable: true, transformer: DateTransformer })
  claimedAt!: Date | null;
}
