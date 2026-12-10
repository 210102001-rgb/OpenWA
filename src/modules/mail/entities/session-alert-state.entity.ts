import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Unique } from 'typeorm';
import { DateTransformer } from '../../../common/transformers/date.transformer';
import { dateColumnType } from '../../../common/utils/column-types';

/** Alert-state kinds persisted per session (main connection). */
export const ALERT_STATE_KINDS = {
  /** One-shot deliberate-stop mark suppressing the disconnect alert. */
  INTENTIONAL_MARK: 'intentional_mark',
  /** Last disconnect-alert attempt (cooldown anchor). */
  DISCONNECT_COOLDOWN: 'disconnect_cooldown',
  /** Last failure-rate alert attempt (cooldown anchor). */
  FAILURE_RATE_COOLDOWN: 'failure_rate_cooldown',
} as const;

export type AlertStateKind = (typeof ALERT_STATE_KINDS)[keyof typeof ALERT_STATE_KINDS];

/**
 * Persisted per-session alert state (main DB), replacing the in-memory Maps the
 * disconnect alert used to keep: a restart no longer forgets a cooldown or a
 * deliberate-stop mark, so a flapping session cannot re-alert immediately after a
 * reboot and an intentional stop during a restart window stays suppressed.
 * Expired rows are pruned periodically (AlertStateService.cleanupExpired).
 */
@Entity('session_alert_states')
@Unique('UQ_session_alert_states_session_kind', ['sessionId', 'kind'])
export class SessionAlertState {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 64 })
  sessionId!: string;

  @Column({ type: 'varchar', length: 48 })
  kind!: string;

  /** When the alert guarded by this row last fired/was attempted (cooldown anchor). */
  @Column({ type: dateColumnType(), nullable: true, transformer: DateTransformer })
  lastAlertAt!: Date | null;

  /** Expiry for time-boxed rows (intentional marks); null for cooldown anchors. */
  @Column({ type: dateColumnType(), nullable: true, transformer: DateTransformer })
  expiresAt!: Date | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
