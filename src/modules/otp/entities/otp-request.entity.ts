import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, Index } from 'typeorm';

/**
 * Replay/duplicate guard for OTP gateway requests. Every generate/verify/send call may carry an
 * optional idempotency key (requestId); a requestId already seen for the same session is rejected,
 * which blocks a replayed or double-submitted request from minting/sending twice.
 */
@Entity('otp_requests')
@Index('IDX_otp_requests_session_requestId', ['sessionId', 'requestId'], { unique: true })
export class OtpRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  sessionId!: string;

  @Column({ type: 'varchar', length: 128 })
  requestId!: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  path!: string | null;

  @Column({ type: 'text', nullable: true })
  body!: string | null;

  @Column({ type: 'varchar', length: 45, nullable: true })
  ipAddress!: string | null;

  @CreateDateColumn()
  createdAt!: Date;
}
