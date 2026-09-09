import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Session } from '../../session/entities/session.entity';
import { DateTransformer } from '../../../common/transformers/date.transformer';
import { dateColumnType } from '../../../common/utils/column-types';

/**
 * OTP lifecycle statuses, mirroring the legacy gateway's state machine:
 *   - PENDING (3): issued, still usable until `expiresAt`.
 *   - CONSUMED (1): verified successfully and spent.
 *   - SUPERSEDED (2): a newer OTP was issued for the same chat, so this one is void.
 * A PENDING entry past `expiresAt` is treated as expired during verification.
 */
export enum OtpStatus {
  CONSUMED = 1,
  SUPERSEDED = 2,
  PENDING = 3,
}

@Entity('otps')
@Index('IDX_otps_session_chat_status', ['sessionId', 'chatId', 'status'])
export class Otp {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // varchar (not uuid) to mirror the authoritative migration DDL and sessions.id — the data
  // connection runs synchronize:false, so a 'uuid' decorator here would only mislead schema diffs.
  @Column({ type: 'varchar' })
  sessionId!: string;

  @ManyToOne(() => Session, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sessionId' })
  session!: Session;

  // The WhatsApp number (dialect) the OTP was issued to, e.g. "628123456789".
  @Column({ type: 'varchar', length: 40 })
  chatId!: string;

  @Column({ type: 'varchar', length: 8 })
  otp!: string;

  @Column({ type: 'int' })
  status!: OtpStatus;

  @Column({ type: dateColumnType(), transformer: DateTransformer })
  expiresAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
