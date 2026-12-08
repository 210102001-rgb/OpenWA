import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

// MAIN connection (always SQLite). Fonnte's per-device settings, one row per session,
// created lazily on first PATCH — a session without a row runs on the defaults below, so
// `getSettings` never 404s for an existing session.
export type AutoreplyScope = 'personal' | 'group' | 'both';
export type ResponseSource = 'autoreply' | 'spreadsheet' | 'flow' | 'ai';

@Entity('session_settings')
export class SessionSettings {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // varchar to match sessions.id; unique — exactly one settings row per session.
  @Index('IDX_session_settings_sessionId', { unique: true })
  @Column({ type: 'varchar' })
  sessionId!: string;

  /** Mark incoming messages as read (blue ticks) automatically. */
  @Column({ type: 'boolean', default: false })
  autoread!: boolean;

  /**
   * Read without sending read receipts. The engines expose no per-message receipt
   * suppression (WhatsApp receipts are an account privacy setting), so silentRead is
   * implemented as: autoread processing happens but sendSeen is NOT called — the sender
   * sees no blue ticks. Stored + honoured that way; see MessageProjector.
   */
  @Column({ type: 'boolean', default: false })
  silentRead!: boolean;

  /** Which chats autoreply answers: personal (1:1), group, or both. */
  @Column({ type: 'varchar', length: 10, default: 'both' })
  autoreplyScope!: AutoreplyScope;

  /**
   * Where automated responses come from. 'autoreply' runs the rule pipeline, 'flow'
   * evaluates flow start triggers, 'ai' runs the AI reply pipeline; 'spreadsheet'
   * remains a guarded no-op (deferred). In-flight conversation state (submission,
   * chaining, flow) is consumed before this gate either way.
   */
  @Column({ type: 'varchar', length: 15, default: 'autoreply' })
  responseSource!: ResponseSource;

  /** Fire the session.authenticated webhook when the device connects. */
  @Column({ type: 'boolean', default: true })
  webhookOnConnect!: boolean;

  /** Fire session.status webhooks on every status change. */
  @Column({ type: 'boolean', default: true })
  webhookOnStatus!: boolean;

  /** When autoreply forwards a message, include its media (engine forward) vs text only. */
  @Column({ type: 'boolean', default: false })
  forwardAttachment!: boolean;

  /** Delete each incoming message for-me after handling (engine deleteMessage, forEveryone=false). */
  @Column({ type: 'boolean', default: false })
  autodelete!: boolean;

  /** Persist incoming messages to the local history. Off = process (autoreply/webhooks) but store nothing. */
  @Column({ type: 'boolean', default: true })
  inboxEnabled!: boolean;

  /** Fallback reply when no autoreply rule matches. */
  @Column({ type: 'boolean', default: false })
  defaultReplyEnabled!: boolean;

  @Column({ type: 'text', nullable: true })
  defaultReplyText!: string | null;

  /** Notify the device owner (ownerPhone) about incoming chats that reach the autoreply stage. */
  @Column({ type: 'boolean', default: false })
  ownerNotificationEnabled!: boolean;

  /** Normalized owner phone (normalizePhone output); required while ownerNotificationEnabled. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  ownerPhone!: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

/** The defaults a session without a settings row runs on (single source of truth). */
export function defaultSessionSettings(sessionId: string): SessionSettings {
  const settings = new SessionSettings();
  settings.sessionId = sessionId;
  settings.autoread = false;
  settings.silentRead = false;
  settings.autoreplyScope = 'both';
  settings.responseSource = 'autoreply';
  settings.webhookOnConnect = true;
  settings.webhookOnStatus = true;
  settings.forwardAttachment = false;
  settings.autodelete = false;
  settings.inboxEnabled = true;
  settings.defaultReplyEnabled = false;
  settings.defaultReplyText = null;
  settings.ownerNotificationEnabled = false;
  settings.ownerPhone = null;
  return settings;
}
