import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, LessThan, In } from 'typeorm';
import { AuditLog, AuditAction, AuditSeverity } from './entities/audit-log.entity';
import { ApiCallLog } from './entities/api-call-log.entity';
import { ApiKey } from '../auth/entities/api-key.entity';
import { createLogger } from '../../common/services/logger.service';
import { getRequestId, getRequestActor } from '../../common/services/request-context';
import { resolveSessionScope } from '../../common/security/session-scope';

/** Upper bound on a single audit-log page, so a large `limit` can't load the whole table at once. */
export const MAX_AUDIT_PAGE_SIZE = 200;

interface AuditContext {
  apiKey?: ApiKey;
  sessionId?: string;
  sessionName?: string;
  ipAddress?: string;
  userAgent?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  metadata?: Record<string, unknown>;
  errorMessage?: string;
}

export interface AuditQueryOptions {
  action?: AuditAction;
  apiKeyId?: string;
  sessionId?: string;
  severity?: AuditSeverity;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}

export interface ApiCallQueryOptions {
  method?: string;
  path?: string;
  sessionId?: string;
  callerId?: string;
  statusCode?: number;
  limit?: number;
  offset?: number;
}

@Injectable()
export class AuditService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger('AuditService');
  private cleanupTimer?: ReturnType<typeof setInterval>;

  constructor(
    @InjectRepository(AuditLog, 'main')
    private readonly auditRepository: Repository<AuditLog>,
    @InjectRepository(ApiCallLog, 'main')
    private readonly apiCallLogRepository: Repository<ApiCallLog>,
  ) {}

  /**
   * Periodically prune audit logs older than AUDIT_RETENTION_DAYS (default 90; set <= 0 to disable)
   * and api call logs older than API_CALL_LOG_RETENTION_DAYS. The API-call table is much noisier
   * than the audit trail, so it gets its own retention knob; when unset it simply follows
   * AUDIT_RETENTION_DAYS (previous behaviour). Runs once at startup, then daily.
   */
  onModuleInit(): void {
    const parsedAudit = Number.parseInt(process.env.AUDIT_RETENTION_DAYS ?? '', 10);
    const auditRetentionDays = Number.isInteger(parsedAudit) ? Math.max(0, parsedAudit) : 90;

    const rawApiDays = process.env.API_CALL_LOG_RETENTION_DAYS;
    const parsedApiDays = rawApiDays !== undefined && rawApiDays !== '' ? Number.parseInt(rawApiDays, 10) : NaN;
    // Unset/invalid → inherit the audit window; explicit <= 0 disables only this prune.
    const apiLogRetentionDays = Number.isInteger(parsedApiDays) ? Math.max(0, parsedApiDays) : auditRetentionDays;

    if (auditRetentionDays <= 0 && apiLogRetentionDays <= 0) {
      this.logger.log('Audit-log retention disabled (AUDIT_RETENTION_DAYS <= 0)');
      return;
    }
    const runPruning = async (): Promise<void> => {
      if (auditRetentionDays > 0) {
        const n = await this.cleanup(auditRetentionDays);
        if (n > 0) this.logger.log(`Pruned ${n} audit log(s) older than ${auditRetentionDays} day(s)`);
      }
      if (apiLogRetentionDays > 0) {
        const n = await this.pruneApiCallLogs(apiLogRetentionDays);
        if (n > 0) this.logger.log(`Pruned ${n} API call log(s) older than ${apiLogRetentionDays} day(s)`);
      }
    };
    runPruning().catch(err =>
      this.logger.error('Audit-log cleanup failed', err instanceof Error ? err.stack : String(err)),
    ); // prune once at startup
    this.cleanupTimer = setInterval(
      () => {
        runPruning().catch(err =>
          this.logger.error('Audit-log cleanup failed', err instanceof Error ? err.stack : String(err)),
        );
      },
      24 * 60 * 60 * 1000,
    );
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
    }
  }

  async log(
    action: AuditAction,
    context: AuditContext = {},
    severity: AuditSeverity = AuditSeverity.INFO,
  ): Promise<AuditLog | null> {
    const requestId = getRequestId();
    const actor = getRequestActor();
    const apiKeyId = context.apiKey?.id ?? actor?.apiKeyId;
    const apiKeyName = context.apiKey?.name ?? actor?.apiKeyName;
    const ipAddress = context.ipAddress ?? actor?.ipAddress;
    const metadata =
      context.metadata || requestId ? { ...(context.metadata ?? {}), ...(requestId ? { requestId } : {}) } : null;
    const auditLog = this.auditRepository.create({
      action,
      severity,
      apiKeyId: apiKeyId || null,
      apiKeyName: apiKeyName || null,
      sessionId: context.sessionId || null,
      sessionName: context.sessionName || null,
      ipAddress: ipAddress || null,
      userAgent: context.userAgent || null,
      method: context.method || null,
      path: context.path || null,
      statusCode: context.statusCode || null,
      metadata,
      errorMessage: context.errorMessage || null,
    });

    try {
      return await this.auditRepository.save(auditLog);
    } catch (error) {
      this.logger.error(
        `Failed to write audit log for ${String(action)}`,
        error instanceof Error ? error.stack : String(error),
        { action: String(action) },
      );
      return null;
    }
  }

  async logInfo(action: AuditAction, context: AuditContext = {}): Promise<AuditLog | null> {
    return this.log(action, context, AuditSeverity.INFO);
  }

  async logWarn(action: AuditAction, context: AuditContext = {}): Promise<AuditLog | null> {
    return this.log(action, context, AuditSeverity.WARN);
  }

  async logError(action: AuditAction, context: AuditContext = {}): Promise<AuditLog | null> {
    return this.log(action, context, AuditSeverity.ERROR);
  }

  async findAll(
    options: AuditQueryOptions = {},
    allowedSessions?: string[] | null,
  ): Promise<{
    data: AuditLog[];
    total: number;
  }> {
    const where: Record<string, unknown> = {};

    if (options.action) where.action = options.action;
    if (options.apiKeyId) where.apiKeyId = options.apiKeyId;
    const sessionScope = resolveSessionScope(allowedSessions, options.sessionId);
    if (sessionScope !== null) {
      if (sessionScope.length === 0) return { data: [], total: 0 };
      where.sessionId = In(sessionScope);
    }
    if (options.severity) where.severity = options.severity;

    if (options.startDate && options.endDate) {
      where.createdAt = Between(options.startDate, options.endDate);
    }

    const requested = options.limit && options.limit > 0 ? options.limit : 50;
    const take = Math.min(requested, MAX_AUDIT_PAGE_SIZE);

    const [data, total] = await this.auditRepository.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      take,
      skip: options.offset && options.offset > 0 ? options.offset : 0,
    });

    return { data, total };
  }

  async findAllApiCallLogs(
    options: ApiCallQueryOptions = {},
    allowedSessions?: string[] | null,
  ): Promise<{
    data: ApiCallLog[];
    total: number;
  }> {
    const where: Record<string, unknown> = {};

    if (options.method) where.method = options.method;
    if (options.path) where.path = options.path;
    if (options.callerId) where.callerId = options.callerId;
    if (options.statusCode) where.statusCode = options.statusCode;

    const sessionScope = resolveSessionScope(allowedSessions, options.sessionId);
    if (sessionScope !== null) {
      if (sessionScope.length === 0) return { data: [], total: 0 };
      where.sessionId = In(sessionScope);
    }

    const requested = options.limit && options.limit > 0 ? options.limit : 50;
    const take = Math.min(requested, MAX_AUDIT_PAGE_SIZE);

    const [data, total] = await this.apiCallLogRepository.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      take,
      skip: options.offset && options.offset > 0 ? options.offset : 0,
    });

    return { data, total };
  }

  async getRecentByApiKey(apiKeyId: string, limit = 10): Promise<AuditLog[]> {
    return this.auditRepository.find({
      where: { apiKeyId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async getRecentBySession(sessionId: string, limit = 10): Promise<AuditLog[]> {
    return this.auditRepository.find({
      where: { sessionId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async cleanup(olderThanDays = 30): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);

    const result = await this.auditRepository.delete({
      createdAt: LessThan(cutoffDate),
    });

    return result.affected || 0;
  }

  /** Prune the high-volume api_call_logs table on its own retention window (see onModuleInit). */
  async pruneApiCallLogs(olderThanDays = 30): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);

    const result = await this.apiCallLogRepository.delete({
      createdAt: LessThan(cutoffDate),
    });

    return result.affected || 0;
  }
}
