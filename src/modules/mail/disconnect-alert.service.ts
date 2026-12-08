import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { User } from '../auth/entities/user.entity';
import { Session, SessionStatus } from '../session/entities/session.entity';
import { EmailSettingsService } from './email-settings.service';
import { MailService } from './mail.service';

/** How long an intentional-stop mark suppresses the alert for its disconnect transition. */
export const INTENTIONAL_MARK_TTL_MS = 5 * 60 * 1000;

/**
 * Email alert when a WhatsApp session drops unexpectedly.
 *
 * Called fire-and-forget from SessionStatusBroadcaster on every ACTUAL (de-duped)
 * transition into DISCONNECTED or FAILED. Recipients are the active users with an email
 * whose allowedSessions contains the session (the ownership model — sessions carry no
 * owner column); when no scoped owner has an email, active ADMIN users with an email
 * are the fallback. Deliberate stops (stop/logout/forceKill/delete/shutdown) call
 * markIntentional first, and maybeAlert consumes that one-shot mark instead of mailing.
 * A per-session cooldown (alertCooldownMinutes) bounds repeats while a session flaps.
 *
 * Cooldown and intentional marks are in-memory: a process restart forgets both, which
 * at worst re-alerts once after a restart — acceptable for an operator notification,
 * and it keeps the hot status path free of extra writes.
 */
@Injectable()
export class DisconnectAlertService {
  private readonly logger = createLogger('DisconnectAlertService');
  /** sessionId → expiry timestamp (ms) of a deliberate-stop mark. */
  private readonly intentionalMarks = new Map<string, number>();
  /** sessionId → timestamp (ms) of the last alert attempt that reached sending. */
  private readonly lastAlertAt = new Map<string, number>();

  constructor(
    private readonly mailService: MailService,
    private readonly emailSettingsService: EmailSettingsService,
    @InjectRepository(User, 'main')
    private readonly userRepository: Repository<User>,
    @InjectRepository(Session, 'data')
    private readonly sessionRepository: Repository<Session>,
    @Optional()
    private readonly auditService?: AuditService,
  ) {}

  /**
   * Mark the next disconnect transition of this session as deliberate (operator stop,
   * logout, force-kill, delete, shutdown). One-shot: maybeAlert consumes the mark.
   */
  markIntentional(sessionId: string): void {
    this.intentionalMarks.set(sessionId, Date.now() + INTENTIONAL_MARK_TTL_MS);
  }

  /**
   * Alert on a transition into DISCONNECTED/FAILED. Never throws and never blocks the
   * caller beyond its own awaits (the broadcaster voids the promise).
   */
  async maybeAlert(sessionId: string, status: SessionStatus): Promise<void> {
    try {
      if (status !== SessionStatus.DISCONNECTED && status !== SessionStatus.FAILED) return;

      if (this.consumeIntentionalMark(sessionId)) {
        this.logger.debug('Disconnect alert suppressed: intentional stop', { sessionId, status });
        return;
      }

      const settings = await this.emailSettingsService.getEffective();
      if (!settings.enabled) {
        this.logger.debug('Disconnect alert skipped: email disabled', { sessionId, status });
        return;
      }

      const cooldownMs = settings.alertCooldownMinutes * 60_000;
      const last = this.lastAlertAt.get(sessionId);
      if (cooldownMs > 0 && last !== undefined && Date.now() - last < cooldownMs) {
        this.logger.debug('Disconnect alert suppressed: cooldown', { sessionId, status });
        return;
      }

      const session = await this.sessionRepository.findOne({ where: { id: sessionId } });
      if (!session) {
        this.logger.debug('Disconnect alert skipped: session no longer exists', { sessionId, status });
        return;
      }

      const recipients = await this.resolveRecipients(sessionId);
      if (recipients.length === 0) {
        this.logger.debug('Disconnect alert skipped: no recipient with an email', { sessionId, status });
        return;
      }

      // Stamp the cooldown at attempt time: a flapping session against a broken SMTP
      // server must not retry on every transition for the whole cooldown window.
      this.lastAlertAt.set(sessionId, Date.now());

      const { subject, text } = this.composeEmail(session, status);
      let sent = 0;
      let lastFailure: string | undefined;
      for (const recipient of recipients) {
        const result = await this.mailService.send(recipient, subject, text);
        if (result.ok) sent += 1;
        else lastFailure = result.message;
      }

      if (sent > 0) {
        this.logger.log('Disconnect alert email sent', { sessionId, status, recipients: sent });
        void this.auditService?.logInfo(AuditAction.SESSION_DISCONNECT_ALERT_SENT, {
          sessionId,
          sessionName: session.name,
          metadata: { status, recipients: sent },
        });
      }
      if (lastFailure !== undefined) {
        this.logger.warn('Disconnect alert email failed', { sessionId, status, error: lastFailure });
        void this.auditService?.logWarn(AuditAction.SESSION_DISCONNECT_ALERT_FAILED, {
          sessionId,
          sessionName: session.name,
          metadata: { status, recipients: recipients.length - sent },
          errorMessage: lastFailure,
        });
      }
    } catch (error) {
      // An alert failure must never disturb session handling.
      this.logger.warn('Disconnect alert failed unexpectedly', {
        sessionId,
        status,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** True (once) when a live intentional mark covers this transition. */
  private consumeIntentionalMark(sessionId: string): boolean {
    const expiresAt = this.intentionalMarks.get(sessionId);
    if (expiresAt === undefined) return false;
    this.intentionalMarks.delete(sessionId);
    return Date.now() <= expiresAt;
  }

  /**
   * Active users with an email whose allowedSessions contains the session; if none,
   * active ADMIN users with an email. An unrestricted (null/empty) allowedSessions is
   * NOT ownership of every session here — the fallback is what covers those operators.
   */
  private async resolveRecipients(sessionId: string): Promise<string[]> {
    const activeUsers = await this.userRepository.find({ where: { isActive: true } });
    const withEmail = activeUsers.filter(user => user.email);
    const owners = withEmail.filter(user => user.allowedSessions?.includes(sessionId));
    const chosen = owners.length > 0 ? owners : withEmail.filter(user => user.role === ApiKeyRole.ADMIN);
    return chosen.map(user => user.email as string);
  }

  private composeEmail(session: Session, status: SessionStatus): { subject: string; text: string } {
    const now = new Date();
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const localTime = now.toLocaleString('id-ID', { timeZone });
    const utcTime = now
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d+Z$/, ' UTC');
    const statusLabel = status === SessionStatus.FAILED ? 'gagal (failed)' : 'terputus (disconnected)';
    const subject =
      status === SessionStatus.FAILED
        ? `[OpenWA] Sesi ${session.name} gagal`
        : `[OpenWA] Sesi ${session.name} terputus`;
    const lines = [
      `Sesi WhatsApp "${session.name}" ${statusLabel}.`,
      '',
      `Nama sesi: ${session.name}`,
      ...(session.phone ? [`Nomor WhatsApp: ${session.phone}`] : []),
      `Status akhir: ${status}`,
      `Waktu kejadian: ${localTime} (${timeZone}) / ${utcTime}`,
      ...(session.lastDisconnectReason ? [`Alasan: ${session.lastDisconnectReason}`] : []),
      '',
      'Sesi ini memerlukan perhatian agar dapat menerima dan mengirim pesan lagi.',
      'Buka dashboard OpenWA → menu Sessions → pilih sesi ini → Reconnect, lalu pindai ulang QR bila diminta.',
      '',
      'Email ini dikirim otomatis oleh OpenWA. Atur penerima dan SMTP di dashboard → Settings → Email.',
    ];
    return { subject, text: lines.join('\n') };
  }
}
