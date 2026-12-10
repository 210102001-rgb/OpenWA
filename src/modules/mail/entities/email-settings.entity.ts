import { Entity, Column, PrimaryColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

/** Default per-session disconnect-alert cooldown (minutes). */
export const EMAIL_DEFAULT_ALERT_COOLDOWN_MINUTES = 15;

/**
 * Deployment-wide SMTP settings for notification email (main connection, singleton row
 * id=1). The password is write-only at the API boundary — stored like the webhook HMAC
 * secret and the AI provider key (plaintext in the main DB, never serialized back;
 * responses carry only `passwordSet` and the last 4 characters). SMTP_* / EMAIL_ENABLED
 * environment variables override individual fields at read time (see
 * EmailSettingsService.getEffective), mirroring the repo's env-over-dashboard precedence.
 */
@Entity('email_settings')
export class EmailSettings {
  /** Singleton: the one settings row always carries id 1. */
  @PrimaryColumn({ type: 'int' })
  id!: number;

  @Column({ type: 'boolean', default: false })
  enabled!: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  host!: string | null;

  @Column({ type: 'int', default: 587 })
  port!: number;

  /** True for implicit TLS (usually port 465); false negotiates STARTTLS when offered. */
  @Column({ type: 'boolean', default: false })
  secure!: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  username!: string | null;

  /** Write-only SMTP password. Null until set; never returned by the API or logged. */
  @Column({ type: 'text', nullable: true })
  password!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  fromName!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  fromAddress!: string | null;

  /** Minimum minutes between two disconnect alerts for the same session (0 = no cooldown). */
  @Column({ type: 'int', default: EMAIL_DEFAULT_ALERT_COOLDOWN_MINUTES })
  alertCooldownMinutes!: number;

  /**
   * Optional HTTPS URL of a publicly hosted brand logo for rendered email. When set,
   * emails reference this URL and attach nothing (Gmail lists CID images as
   * attachments); null falls back to the dashboard-hosted logo, then the inline CID.
   */
  @Column({ type: 'varchar', length: 1024, nullable: true })
  logoUrl!: string | null;

  /** Send failure-rate alert toggle (evaluated periodically per session). Off until armed. */
  @Column({ type: 'boolean', default: false })
  failureAlertEnabled!: boolean;

  /** Failure percentage (failed / attempts) at or above which a session alerts. */
  @Column({ type: 'int', default: 20 })
  failureAlertThresholdPercent!: number;

  /** Trailing evaluation window in minutes for the failure rate. */
  @Column({ type: 'int', default: 60 })
  failureAlertWindowMinutes!: number;

  /** Minimum attempts in the window before a session can alert (one failure never alerts). */
  @Column({ type: 'int', default: 10 })
  failureAlertMinAttempts!: number;

  /** Minimum minutes between two failure-rate alerts for the same session (0 = no cooldown). */
  @Column({ type: 'int', default: 60 })
  failureAlertCooldownMinutes!: number;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
