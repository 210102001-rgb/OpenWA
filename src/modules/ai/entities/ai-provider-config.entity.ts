import { Entity, Column, Index, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

export type AiForwardOnFallback = 'none' | 'owner' | 'rotator';

/** Fallback text used when the owner never customized one. */
export const AI_DEFAULT_FALLBACK_TEXT =
  'Maaf, saya belum bisa menjawab pertanyaan itu. Admin kami akan membantu Anda secepatnya.';
/** Default idf-weighted coverage score (0–1) a chunk must reach to count as knowledge. */
export const AI_DEFAULT_MIN_SCORE = 0.2;

// MAIN connection (always SQLite): hardcode simple-json/datetime column types.
/**
 * Per-owner OpenAI-compatible provider configuration for the Fase 4 AI reply pipeline.
 * One row per owner. The API key is write-only at the API boundary: it is stored like the
 * webhook HMAC secret (plaintext in the main DB, never serialized back — responses carry
 * only `apiKeySet` and the last 4 characters). `baseUrl` is SSRF-guarded at save time and
 * again at call time through the shared safe-fetch guard (SSRF_ALLOWED_HOSTS /
 * WEBHOOK_SSRF_PROTECT escape hatches apply, same as submission webhooks).
 */
@Index('IDX_ai_provider_configs_owner', ['ownerId'], { unique: true })
@Entity('ai_provider_configs')
export class AiProviderConfig {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 36 })
  ownerId!: string;

  /** OpenAI-compatible base URL, e.g. https://api.openai.com/v1 (no trailing slash). */
  @Column({ type: 'varchar', length: 2048 })
  baseUrl!: string;

  @Column({ type: 'varchar', length: 200 })
  model!: string;

  /** Write-only provider key. Null until the owner sets one; never returned by the API. */
  @Column({ type: 'text', nullable: true })
  apiKey!: string | null;

  @Column({ type: 'float', nullable: true })
  temperature!: number | null;

  @Column({ type: 'int', nullable: true })
  maxTokens!: number | null;

  /** Optional owner instruction prepended to the built-in knowledge-only system prompt. */
  @Column({ type: 'text', nullable: true })
  systemPrompt!: string | null;

  /** Sent when the AI cannot answer (no knowledge, provider failure, disabled). */
  @Column({ type: 'text', default: AI_DEFAULT_FALLBACK_TEXT })
  fallbackText!: string;

  /** Where a fallback summary goes: nowhere, the device owner, or one rotator pick. */
  @Column({ type: 'varchar', length: 16, default: 'none' })
  forwardOnFallback!: AiForwardOnFallback;

  /** Rotator pool drawn from when forwardOnFallback is 'rotator'. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  forwardRotatorId!: string | null;

  /** How many recent chat messages ride along as conversation history. */
  @Column({ type: 'int', default: 10 })
  historyWindow!: number;

  /** Provider call deadline; the pipeline falls back when it passes. */
  @Column({ type: 'int', default: 30000 })
  timeoutMs!: number;

  /** Minimum retrieval score (0–1) for the best chunk; below it the pipeline falls back. */
  @Column({ type: 'float', default: AI_DEFAULT_MIN_SCORE })
  minScore!: number;

  /** Knowledge chunks handed to the provider per answer. */
  @Column({ type: 'int', default: 4 })
  topK!: number;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
