import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { Session, SessionStatus } from '../session/entities/session.entity';
import { Message, MessageDirection, MessageStatus } from '../message/entities/message.entity';
import { failureCategoryOf } from '../message/send-error-classifier';
import { CacheService } from '../../common/cache';

/**
 * SQL for the time-series timestamp bucket, per DB dialect. SQLite has strftime(); Postgres has
 * neither strftime nor a case-insensitive bare `m.createdAt` (unquoted it folds to lowercase and
 * misses the quoted "createdAt" column) — so it needs to_char() with a quoted column. The hour
 * format yields an identical zero-padded, chronologically-sortable label on both engines, so the
 * GROUP BY/ORDER BY on the alias and the downstream map() are unchanged.
 */
export function timeSeriesTimestampSql(dbType: string, interval: 'hour' | 'day'): string {
  if (dbType === 'postgres') {
    const fmt = interval === 'hour' ? 'YYYY-MM-DD HH24:00:00' : 'YYYY-MM-DD';
    return `to_char(m."createdAt", '${fmt}')`;
  }
  const fmt = interval === 'hour' ? '%Y-%m-%d %H:00:00' : '%Y-%m-%d';
  return `strftime('${fmt}', m.createdAt)`;
}

/** SQL for the integer hour-of-day (0-23) bucket, per DB dialect. */
export function hourBucketSql(dbType: string): string {
  return dbType === 'postgres'
    ? `CAST(EXTRACT(HOUR FROM m."createdAt") AS INTEGER)`
    : `CAST(strftime('%H', m.createdAt) AS INTEGER)`;
}

/**
 * SQL for the most-recent-activity timestamp (MAX of createdAt) as an identical text format on both
 * engines. SQLite's MAX over a `datetime` column returns the stored text; Postgres returns a timestamp
 * the driver hydrates to a JS Date (serialized to a different ISO string). to_char/strftime pin both
 * to `YYYY-MM-DD HH:MM:SS`, matching the format the time-series buckets already use, so the lastActive
 * field is stable regardless of the backing database.
 */
export function maxCreatedAtSql(dbType: string): string {
  return dbType === 'postgres'
    ? `to_char(MAX(m."createdAt"), 'YYYY-MM-DD HH24:MI:SS')`
    : `strftime('%Y-%m-%d %H:%M:%S', MAX(m.createdAt))`;
}

export interface OverviewStats {
  sessions: {
    active: number;
    total: number;
    byStatus: Record<string, number>;
  };
  messages: {
    sent: number;
    received: number;
    failed: number;
    today: { sent: number; received: number };
  };
}

export interface TimeSeriesPoint {
  timestamp: string;
  sent: number;
  received: number;
}

export interface MessageStats {
  timeSeries: TimeSeriesPoint[];
  byType: Record<string, number>;
  bySession: Array<{ sessionId: string; name: string; sent: number; received: number }>;
  topChats: Array<{ chatId: string; chatName: string | null; messageCount: number }>;
}

export interface SendObservability {
  period: '7d' | '30d';
  since: string;
  dailyBySession: Array<{ date: string; sessionId: string; sessionName: string; sent: number; failed: number }>;
  latency: Array<{
    sessionId: string | null;
    sessionName: string;
    samples: number;
    p50Ms: number | null;
    p95Ms: number | null;
  }>;
  failureBreakdown: Array<{ category: string; count: number }>;
  sessionHealth: Array<{
    sessionId: string;
    name: string;
    status: string;
    connectedAt: string | null;
    uptimeSeconds: number | null;
    lastDisconnectReason: string | null;
    sent: number;
    failed: number;
    failurePercent: number;
  }>;
}

/** Nearest-rank percentile of a numeric sample; null for an empty sample. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1];
}

export interface SessionStats {
  session: { id: string; name: string; status: string };
  messages: { sent: number; received: number; today: number; failed: number };
  topChats: Array<{ chatId: string; chatName: string | null; count: number; lastActive: string }>;
  hourlyActivity: Array<{ hour: number; sent: number; received: number }>;
}

@Injectable()
export class StatsService {
  /**
   * In-process TTL memo for the aggregate responses, keyed by query shape ('overview',
   * 'messages:<period>', 'session:<id>'). The aggregates run GROUP BY scans over the whole
   * messages table — on the default SQLite backend synchronously on the event loop — so
   * dashboard polling would otherwise re-run them on every request. TTL-only invalidation:
   * entries expire after stats.cacheTtlMs; there is no write-path hook. Session-scoped entries
   * are additionally re-validated on serve (getSessionStats), so a deleted session is not
   * resurrected from the memo. Key cardinality is
   * bounded (4 global shapes + one per session), so no size eviction is needed.
   */
  private readonly memo = new Map<string, { expiresAt: number; value: unknown }>();

  constructor(
    @InjectRepository(Session, 'data')
    private readonly sessionRepo: Repository<Session>,
    @InjectRepository(Message, 'data')
    private readonly messageRepo: Repository<Message>,
    private readonly cacheService: CacheService,
    private readonly configService: ConfigService,
  ) {}

  /** The data-connection dialect ('sqlite' | 'postgres'), used to pick portable date SQL. */
  private get dataDbType(): string {
    return this.messageRepo.manager.dataSource.options.type;
  }

  /** Memo TTL in ms; 0 disables memoization (every request hits the DB). Read per call. */
  private get memoTtlMs(): number {
    return this.configService.get<number>('stats.cacheTtlMs', 30000);
  }

  /** Returns the memoized value for `key` while fresh; otherwise computes, stores, returns it. */
  private async memoized<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const ttl = this.memoTtlMs;
    if (ttl <= 0) return compute();
    const now = Date.now();
    const hit = this.memo.get(key);
    if (hit && hit.expiresAt > now) return hit.value as T;
    const value = await compute();
    this.memo.set(key, { expiresAt: now + ttl, value });
    return value;
  }

  async getOverview(): Promise<OverviewStats> {
    return this.memoized('overview', () => this.loadOverview());
  }

  private async loadOverview(): Promise<OverviewStats> {
    // Get session stats
    const sessions = await this.sessionRepo.find();
    const byStatus: Record<string, number> = {};
    let active = 0;

    for (const session of sessions) {
      byStatus[session.status] = (byStatus[session.status] || 0) + 1;
      if (session.status === SessionStatus.READY) active++;
    }

    // Get message stats
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const messageStats = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.direction', 'direction')
      .addSelect('COUNT(*)', 'count')
      .groupBy('m.direction')
      .getRawMany<{ direction: string; count: string }>();

    const todayStats = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.direction', 'direction')
      .addSelect('COUNT(*)', 'count')
      .where('m.createdAt >= :todayStart', { todayStart })
      .groupBy('m.direction')
      .getRawMany<{ direction: string; count: string }>();

    const sent = parseInt(messageStats.find(m => m.direction === 'outgoing')?.count || '0');
    const received = parseInt(messageStats.find(m => m.direction === 'incoming')?.count || '0');
    const todaySent = parseInt(todayStats.find(m => m.direction === 'outgoing')?.count || '0');
    const todayReceived = parseInt(todayStats.find(m => m.direction === 'incoming')?.count || '0');

    // Count failed messages
    const failed = await this.messageRepo.count({
      where: { status: MessageStatus.FAILED },
    });

    // Cache session stats
    await this.cacheService.setSessionsStats({
      active,
      total: sessions.length,
      byStatus,
    });

    return {
      sessions: {
        active,
        total: sessions.length,
        byStatus,
      },
      messages: {
        sent,
        received,
        failed,
        today: { sent: todaySent, received: todayReceived },
      },
    };
  }

  async getMessageStats(period: '24h' | '7d' | '30d'): Promise<MessageStats> {
    return this.memoized(`messages:${period}`, () => this.loadMessageStats(period));
  }

  private async loadMessageStats(period: '24h' | '7d' | '30d'): Promise<MessageStats> {
    const since = this.getPeriodStart(period);
    const interval = period === '24h' ? 'hour' : 'day';

    // Time series - using raw query for SQLite compatibility
    const timeSeries = await this.getTimeSeries(since, interval);

    // By type. Rows with no body AND no metadata are content-less system/event rows (e.g. @lid
    // privacy-user events the engine maps to `unknown`) — counting them would put a misleading
    // "unknown" slice in the by-type chart, so they're excluded from the aggregation.
    const byTypeRaw = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.type', 'type')
      .addSelect('COUNT(*)', 'count')
      .where('m.createdAt >= :since', { since })
      .andWhere("(m.body IS NOT NULL AND m.body != '') OR m.metadata IS NOT NULL")
      .groupBy('m.type')
      .getRawMany<{ type: string; count: string }>();

    const byType: Record<string, number> = {};
    for (const row of byTypeRaw) {
      byType[row.type || 'unknown'] = parseInt(row.count);
    }

    // By session
    const bySessionRaw = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.sessionId', 'sessionId')
      .addSelect('m.direction', 'direction')
      .addSelect('COUNT(*)', 'count')
      .where('m.createdAt >= :since', { since })
      .groupBy('m.sessionId')
      .addGroupBy('m.direction')
      .getRawMany<{ sessionId: string; direction: string; count: string }>();

    const sessionMap = new Map<string, { sent: number; received: number }>();
    for (const row of bySessionRaw) {
      if (!sessionMap.has(row.sessionId)) {
        sessionMap.set(row.sessionId, { sent: 0, received: 0 });
      }
      const entry = sessionMap.get(row.sessionId)!;
      if (row.direction === 'outgoing') entry.sent = parseInt(row.count);
      else entry.received = parseInt(row.count);
    }

    const sessions = await this.sessionRepo.find();
    const sessionNames = new Map(sessions.map(s => [s.id, s.name]));

    const bySession = Array.from(sessionMap.entries()).map(([sessionId, stats]) => ({
      sessionId,
      name: sessionNames.get(sessionId) || 'Unknown',
      ...stats,
    }));

    // Top chats
    const topChats = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.chatId', 'chatId')
      .addSelect('COUNT(*)', 'messageCount')
      .addSelect('MAX(m.chatName)', 'chatName')
      .where('m.createdAt >= :since', { since })
      .groupBy('m.chatId')
      // Order by the aggregate expression, not the "messageCount" alias: Postgres folds an unquoted
      // ORDER BY messageCount to lowercase and 42703s against the quoted alias (SQLite tolerated it).
      .orderBy('COUNT(*)', 'DESC')
      .limit(10)
      .getRawMany<{ chatId: string; messageCount: string; chatName: string | null }>();

    return {
      timeSeries,
      byType,
      bySession,
      topChats: topChats.map(c => ({
        chatId: c.chatId,
        chatName: c.chatName ?? null,
        messageCount: parseInt(c.messageCount),
      })),
    };
  }

  async getSessionStats(sessionId: string): Promise<SessionStats> {
    // The memo has no write-path hook, so a `session:<id>` entry can outlive its session row and
    // would keep serving a deleted session's stats until the TTL expires. Re-check existence on
    // every call — a cheap primary-key lookup next to the aggregate scans the memo exists to
    // avoid — and drop the stale entry instead of serving it.
    const key = `session:${sessionId}`;
    if ((await this.sessionRepo.count({ where: { id: sessionId } })) === 0) {
      this.memo.delete(key);
      throw new NotFoundException('Session not found');
    }
    return this.memoized(key, () => this.loadSessionStats(sessionId));
  }

  private async loadSessionStats(sessionId: string): Promise<SessionStats> {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session) {
      throw new NotFoundException('Session not found');
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    // Message counts
    const stats = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.direction', 'direction')
      .addSelect('COUNT(*)', 'count')
      .where('m.sessionId = :sessionId', { sessionId })
      .groupBy('m.direction')
      .getRawMany<{ direction: string; count: string }>();

    const todayCount = await this.messageRepo
      .createQueryBuilder('m')
      .where('m.sessionId = :sessionId', { sessionId })
      .andWhere('m.createdAt >= :todayStart', { todayStart })
      .getCount();

    const sent = parseInt(stats.find(s => s.direction === 'outgoing')?.count || '0');
    const received = parseInt(stats.find(s => s.direction === 'incoming')?.count || '0');

    // Count failed messages for this session
    const failed = await this.messageRepo.count({
      where: { sessionId, status: MessageStatus.FAILED },
    });

    // Top chats for this session
    const topChats = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.chatId', 'chatId')
      .addSelect('COUNT(*)', 'count')
      .addSelect(maxCreatedAtSql(this.dataDbType), 'lastActive')
      .addSelect('MAX(m.chatName)', 'chatName')
      .where('m.sessionId = :sessionId', { sessionId })
      .groupBy('m.chatId')
      .orderBy('count', 'DESC')
      .limit(10)
      .getRawMany<{ chatId: string; count: string; lastActive: string; chatName: string | null }>();

    // Hourly activity (last 24h)
    const hourlyActivity = await this.getHourlyActivity(sessionId);

    return {
      session: { id: session.id, name: session.name, status: session.status },
      messages: { sent, received, today: todayCount, failed },
      topChats: topChats.map(c => ({
        chatId: c.chatId,
        chatName: c.chatName ?? null,
        count: parseInt(c.count),
        lastActive: c.lastActive,
      })),
      hourlyActivity,
    };
  }

  /**
   * Send observability for the dashboard panel: sent/failed per session per day,
   * engine-call latency percentiles (from messages.send_duration_ms, recorded since
   * the durable-queue migration; older rows simply contribute no samples), the
   * failure-category breakdown (stored error codes; legacy rows without one land in
   * 'unknown' rather than being guessed), and per-session health. Health uptime is
   * derived from sessions.connectedAt while READY — the only recorded ready
   * transition available; sessions without one report null instead of a fabricated
   * uptime. Memoized like the other aggregates.
   */
  async getSendObservability(period: '7d' | '30d'): Promise<SendObservability> {
    return this.memoized(`observability:${period}`, () => this.loadSendObservability(period));
  }

  private async loadSendObservability(period: '7d' | '30d'): Promise<SendObservability> {
    const since = this.getPeriodStart(period);
    const sessions = await this.sessionRepo.find();
    const sessionNames = new Map(sessions.map(s => [s.id, s.name]));
    const sentStatuses = [MessageStatus.SENT, MessageStatus.DELIVERED, MessageStatus.READ];

    // Sent/failed per session per day.
    const dailyRaw = await this.messageRepo
      .createQueryBuilder('m')
      .select(timeSeriesTimestampSql(this.dataDbType, 'day'), 'bucket')
      .addSelect('m.sessionId', 'sessionId')
      .addSelect(`SUM(CASE WHEN m.status IN ('sent','delivered','read') THEN 1 ELSE 0 END)`, 'sent')
      .addSelect(`SUM(CASE WHEN m.status = 'failed' THEN 1 ELSE 0 END)`, 'failed')
      .where('m.createdAt >= :since', { since })
      .andWhere('m.direction = :direction', { direction: MessageDirection.OUTGOING })
      .andWhere('m.status IN (:...statuses)', { statuses: [...sentStatuses, MessageStatus.FAILED] })
      .groupBy('bucket')
      .addGroupBy('m.sessionId')
      .orderBy('bucket', 'ASC')
      .getRawMany<{ bucket: string; sessionId: string; sent: string; failed: string }>();
    const dailyBySession = dailyRaw.map(row => ({
      date: row.bucket,
      sessionId: row.sessionId,
      sessionName: sessionNames.get(row.sessionId) || 'Unknown',
      sent: parseInt(row.sent || '0'),
      failed: parseInt(row.failed || '0'),
    }));

    // Latency percentiles from recorded engine-call durations.
    const durationRows = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.sessionId', 'sessionId')
      .addSelect('m.sendDurationMs', 'durationMs')
      .where('m.createdAt >= :since', { since })
      .andWhere('m.direction = :direction', { direction: MessageDirection.OUTGOING })
      .andWhere('m.sendDurationMs IS NOT NULL')
      .getRawMany<{ sessionId: string; durationMs: string }>();
    const durationsBySession = new Map<string, number[]>();
    const allDurations: number[] = [];
    for (const row of durationRows) {
      const value = parseInt(row.durationMs);
      if (Number.isNaN(value)) continue;
      allDurations.push(value);
      const list = durationsBySession.get(row.sessionId) ?? [];
      list.push(value);
      durationsBySession.set(row.sessionId, list);
    }
    const latency: SendObservability['latency'] = [
      {
        sessionId: null,
        sessionName: 'All sessions',
        samples: allDurations.length,
        p50Ms: percentile(allDurations, 50),
        p95Ms: percentile(allDurations, 95),
      },
      ...[...durationsBySession.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([sessionId, values]) => ({
          sessionId,
          sessionName: sessionNames.get(sessionId) || 'Unknown',
          samples: values.length,
          p50Ms: percentile(values, 50),
          p95Ms: percentile(values, 95),
        })),
    ];

    // Failure breakdown by stored error code (legacy rows: 'unknown').
    const failureRaw = await this.messageRepo
      .createQueryBuilder('m')
      .select('m.errorCode', 'errorCode')
      .addSelect('COUNT(*)', 'count')
      .where('m.createdAt >= :since', { since })
      .andWhere('m.direction = :direction', { direction: MessageDirection.OUTGOING })
      .andWhere('m.status = :status', { status: MessageStatus.FAILED })
      .groupBy('m.errorCode')
      .getRawMany<{ errorCode: string | null; count: string }>();
    const byCategory = new Map<string, number>();
    for (const row of failureRaw) {
      const category = failureCategoryOf(row.errorCode);
      byCategory.set(category, (byCategory.get(category) ?? 0) + parseInt(row.count || '0'));
    }
    const failureBreakdown = [...byCategory.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count);

    // Session health: current status + window totals; uptime from connectedAt while READY.
    const totalsBySession = new Map<string, { sent: number; failed: number }>();
    for (const day of dailyBySession) {
      const totals = totalsBySession.get(day.sessionId) ?? { sent: 0, failed: 0 };
      totals.sent += day.sent;
      totals.failed += day.failed;
      totalsBySession.set(day.sessionId, totals);
    }
    const now = Date.now();
    const sessionHealth = sessions.map(session => {
      const totals = totalsBySession.get(session.id) ?? { sent: 0, failed: 0 };
      const attempts = totals.sent + totals.failed;
      const connectedAt = session.connectedAt ? new Date(session.connectedAt) : null;
      return {
        sessionId: session.id,
        name: session.name,
        status: session.status,
        connectedAt: connectedAt ? connectedAt.toISOString() : null,
        uptimeSeconds:
          session.status === SessionStatus.READY && connectedAt
            ? Math.max(0, Math.floor((now - connectedAt.getTime()) / 1000))
            : null,
        lastDisconnectReason: session.lastDisconnectReason ?? null,
        sent: totals.sent,
        failed: totals.failed,
        failurePercent: attempts > 0 ? Math.round((totals.failed / attempts) * 1000) / 10 : 0,
      };
    });

    return { period, since: since.toISOString(), dailyBySession, latency, failureBreakdown, sessionHealth };
  }

  private getPeriodStart(period: '24h' | '7d' | '30d'): Date {
    const now = new Date();
    switch (period) {
      case '24h':
        return new Date(now.getTime() - 24 * 60 * 60 * 1000);
      case '7d':
        return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      case '30d':
        return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }
  }

  private async getTimeSeries(since: Date, interval: 'hour' | 'day'): Promise<TimeSeriesPoint[]> {
    // Alias the bucket as `bucket`, not `timestamp`: `timestamp` is a reserved type keyword in
    // PostgreSQL, so `GROUP BY timestamp` is not read as the output alias and the query 500s
    // ("column m.createdAt must appear in the GROUP BY"). SQLite tolerates it, hence the dialect-only
    // bug. The API field stays `timestamp` (mapped below).
    const raw = await this.messageRepo
      .createQueryBuilder('m')
      .select(timeSeriesTimestampSql(this.dataDbType, interval), 'bucket')
      .addSelect(`SUM(CASE WHEN m.direction = 'outgoing' THEN 1 ELSE 0 END)`, 'sent')
      .addSelect(`SUM(CASE WHEN m.direction = 'incoming' THEN 1 ELSE 0 END)`, 'received')
      .where('m.createdAt >= :since', { since })
      .groupBy('bucket')
      .orderBy('bucket', 'ASC')
      .getRawMany<{ bucket: string; sent: string; received: string }>();

    return raw.map(r => ({
      timestamp: r.bucket,
      sent: parseInt(r.sent || '0'),
      received: parseInt(r.received || '0'),
    }));
  }

  private async getHourlyActivity(sessionId: string): Promise<Array<{ hour: number; sent: number; received: number }>> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const raw = await this.messageRepo
      .createQueryBuilder('m')
      .select(hourBucketSql(this.dataDbType), 'hour')
      .addSelect(`SUM(CASE WHEN m.direction = 'outgoing' THEN 1 ELSE 0 END)`, 'sent')
      .addSelect(`SUM(CASE WHEN m.direction = 'incoming' THEN 1 ELSE 0 END)`, 'received')
      .where('m.sessionId = :sessionId', { sessionId })
      .andWhere('m.createdAt >= :since', { since })
      .groupBy('hour')
      .orderBy('hour', 'ASC')
      .getRawMany<{ hour: string; sent: string; received: string }>();

    // Fill in missing hours
    const result: Array<{ hour: number; sent: number; received: number }> = [];
    const hourMap = new Map(raw.map(r => [parseInt(r.hour), r]));

    for (let h = 0; h < 24; h++) {
      const data = hourMap.get(h);
      result.push({
        hour: h,
        sent: data ? parseInt(data.sent || '0') : 0,
        received: data ? parseInt(data.received || '0') : 0,
      });
    }

    return result;
  }
}
