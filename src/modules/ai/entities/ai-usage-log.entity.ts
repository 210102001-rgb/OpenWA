import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn } from 'typeorm';

export type AiFallbackReason = 'none' | 'no_knowledge' | 'provider_error' | 'timeout' | 'disabled';

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * One AI pipeline invocation (live reply, flow ai_reply node, or dashboard test — tests
 * carry `isTest`). Token counts are the provider's own usage report when it sends one;
 * they stay null on fallbacks that never reached the provider.
 */
@Index('IDX_ai_usage_logs_owner_created', ['ownerId', 'createdAt'])
@Entity('ai_usage_logs')
export class AiUsageLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  @Column({ type: 'varchar', length: 36, nullable: true })
  sessionId!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  chatId!: string | null;

  @Column({ type: 'int' })
  latencyMs!: number;

  @Column({ type: 'int', nullable: true })
  promptTokens!: number | null;

  @Column({ type: 'int', nullable: true })
  completionTokens!: number | null;

  /** Knowledge chunks handed to the provider (0 when retrieval found nothing usable). */
  @Column({ type: 'int', default: 0 })
  retrievedCount!: number;

  @Column({ type: 'varchar', length: 20, default: 'none' })
  fallbackReason!: AiFallbackReason;

  @Column({ type: 'boolean', default: false })
  isTest!: boolean;

  @CreateDateColumn()
  createdAt!: Date;
}
