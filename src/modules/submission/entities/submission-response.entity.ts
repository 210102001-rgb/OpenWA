import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn } from 'typeorm';
import { SubmissionAnswer } from '../../conversation/entities/conversation-state.entity';

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/** One completed submission: who answered, and the Q&A pairs in question order. */
@Index('IDX_submission_responses_form', ['formId', 'completedAt'])
@Entity('submission_responses')
export class SubmissionResponse {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  formId!: string;

  @Column({ type: 'varchar', length: 36 })
  sessionId!: string;

  @Column({ type: 'varchar', length: 32 })
  senderPhone!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  senderName!: string | null;

  @Column({ type: 'simple-json' })
  answers!: SubmissionAnswer[];

  @Column({ type: 'datetime' })
  completedAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;
}
