import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { ALERT_STATE_KINDS, SessionAlertState } from './entities/session-alert-state.entity';

/**
 * Persisted per-session alert state (main DB): disconnect-alert cooldowns,
 * deliberate-stop (intentional) marks, and failure-rate cooldowns. Replaces the
 * in-memory Maps that vanished on restart — a reboot no longer resets a cooldown
 * (re-alerting a flapping session immediately) or forgets that a stop was deliberate.
 *
 * Every operation is best-effort: a DB fault logs and degrades to "no persisted
 * state" instead of disturbing session handling. The repository is @Optional so
 * direct-construction unit tests without the main connection keep working
 * (in-memory fallback lives in DisconnectAlertService).
 */
@Injectable()
export class AlertStateService {
  private readonly logger = createLogger('AlertStateService');

  constructor(
    @Optional()
    @InjectRepository(SessionAlertState, 'main')
    private readonly stateRepository?: Repository<SessionAlertState>,
  ) {}

  /** Record a deliberate-stop mark expiring after ttlMs (one-shot, consumed by the alert path). */
  async markIntentional(sessionId: string, ttlMs: number, now: Date = new Date()): Promise<void> {
    await this.upsert(sessionId, ALERT_STATE_KINDS.INTENTIONAL_MARK, {
      expiresAt: new Date(now.getTime() + ttlMs),
      lastAlertAt: null,
    });
  }

  /** True (once) when a live intentional mark covers this transition; consumes the mark. */
  async consumeIntentionalMark(sessionId: string, now: Date = new Date()): Promise<boolean> {
    if (!this.stateRepository) return false;
    try {
      const row = await this.stateRepository.findOne({
        where: { sessionId, kind: ALERT_STATE_KINDS.INTENTIONAL_MARK },
      });
      if (!row) return false;
      await this.stateRepository.delete({ id: row.id });
      return row.expiresAt != null && now.getTime() <= new Date(row.expiresAt).getTime();
    } catch (error) {
      this.logger.warn('Consuming intentional mark failed', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /** Last alert-attempt timestamp (ms) for a cooldown kind, or undefined when never alerted. */
  async lastAlertAt(sessionId: string, kind: string): Promise<number | undefined> {
    if (!this.stateRepository) return undefined;
    try {
      const row = await this.stateRepository.findOne({ where: { sessionId, kind } });
      return row?.lastAlertAt ? new Date(row.lastAlertAt).getTime() : undefined;
    } catch (error) {
      this.logger.warn('Reading alert cooldown failed', {
        sessionId,
        kind,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }

  /** Stamp a cooldown anchor at alert-attempt time. */
  async stampAlert(sessionId: string, kind: string, now: Date = new Date()): Promise<void> {
    await this.upsert(sessionId, kind, { lastAlertAt: now, expiresAt: null });
  }

  /** True when a cooldown of cooldownMs is still running for this session/kind. */
  async isCoolingDown(sessionId: string, kind: string, cooldownMs: number, now: Date = new Date()): Promise<boolean> {
    if (cooldownMs <= 0) return false;
    const last = await this.lastAlertAt(sessionId, kind);
    return last !== undefined && now.getTime() - last < cooldownMs;
  }

  /**
   * Delete expired intentional marks and cooldown anchors older than 30 days, so the
   * table stays bounded (one row per session/kind at most, and dead sessions age out).
   * Returns how many rows were removed.
   */
  async cleanupExpired(now: Date = new Date()): Promise<number> {
    if (!this.stateRepository) return 0;
    try {
      const expiredMarks = await this.stateRepository.delete({
        kind: ALERT_STATE_KINDS.INTENTIONAL_MARK,
        expiresAt: LessThan(now),
      });
      const staleAnchors = await this.stateRepository.delete({
        lastAlertAt: LessThan(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)),
      });
      return (expiredMarks.affected ?? 0) + (staleAnchors.affected ?? 0);
    } catch (error) {
      this.logger.warn('Alert-state cleanup failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return 0;
    }
  }

  private async upsert(
    sessionId: string,
    kind: string,
    fields: { lastAlertAt: Date | null; expiresAt: Date | null },
  ): Promise<void> {
    if (!this.stateRepository) return;
    try {
      const existing = await this.stateRepository.findOne({ where: { sessionId, kind } });
      if (existing) {
        existing.lastAlertAt = fields.lastAlertAt;
        existing.expiresAt = fields.expiresAt;
        await this.stateRepository.save(existing);
      } else {
        await this.stateRepository.save(this.stateRepository.create({ sessionId, kind, ...fields }));
      }
    } catch (error) {
      this.logger.warn('Persisting alert state failed', {
        sessionId,
        kind,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
