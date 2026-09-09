// A session-scoped ADMIN key (allowedSessions set) must not read another tenant's audit rows.
// The ApiKeyGuard fence only reads route params, so `GET /api/audit?sessionId=...` (a QUERY param)
// bypasses it — with no param at all, an unscoped findAll returns every tenant's rows. These run
// against a real in-memory DB so the scoping is exercised end-to-end, not asserted on a mock.
import { DataSource } from 'typeorm';
import { AuditService } from './audit.service';
import { AuditLog, AuditAction, AuditSeverity } from './entities/audit-log.entity';
import { ApiCallLog } from './entities/api-call-log.entity';

describe('AuditService session-scoped findAll', () => {
  let ds: DataSource;
  let service: AuditService;

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [AuditLog, ApiCallLog],
      synchronize: true,
    });
    await ds.initialize();
    const repo = ds.getRepository(AuditLog);
    const apiCallLogRepo = ds.getRepository(ApiCallLog);
    service = new AuditService(repo, apiCallLogRepo);
    for (const sessionId of ['sessA', 'sessB']) {
      await repo.save(repo.create({ action: AuditAction.SESSION_CREATED, severity: AuditSeverity.INFO, sessionId }));
    }
    for (const sessionId of ['sessA', 'sessB']) {
      await apiCallLogRepo.save(
        apiCallLogRepo.create({
          method: 'POST',
          path: '/api/messages',
          sessionId,
          callerId: 'key-1',
          statusCode: 200,
          durationMs: 12,
        }),
      );
    }
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('a key scoped to sessA sees only sessA rows, never sessB', async () => {
    const { data, total } = await service.findAll({}, ['sessA']);
    expect(data.map(r => r.sessionId)).toEqual(['sessA']);
    expect(total).toBe(1);
  });

  it('a scoped key with NO sessionId param does not leak other tenants (the where={} leak)', async () => {
    const { data } = await service.findAll({}, ['sessA']);
    expect(data.every(r => r.sessionId === 'sessA')).toBe(true);
  });

  it('a scoped key requesting sessB (outside its scope) gets nothing, not sessB', async () => {
    const { data, total } = await service.findAll({ sessionId: 'sessB' }, ['sessA']);
    expect(data).toEqual([]);
    expect(total).toBe(0);
  });

  it('an unrestricted key (null allowlist) still sees all tenants', async () => {
    const { total } = await service.findAll({}, null);
    expect(total).toBe(2);
  });

  it('an unrestricted key can still narrow to a single session via the query param', async () => {
    const { data } = await service.findAll({ sessionId: 'sessB' }, null);
    expect(data.map(r => r.sessionId)).toEqual(['sessB']);
  });
});

describe('AuditService session-scoped findAllApiCallLogs', () => {
  let ds: DataSource;
  let service: AuditService;

  // The fence on the route (@RequireUnscopedKey) was lifted so a session-confined ADMIN key can read
  // API call logs for its OWN sessions only — the service must scope rows exactly like findAll does.
  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [AuditLog, ApiCallLog],
      synchronize: true,
    });
    await ds.initialize();
    const repo = ds.getRepository(AuditLog);
    const apiCallLogRepo = ds.getRepository(ApiCallLog);
    service = new AuditService(repo, apiCallLogRepo);
    // No audit rows needed here, only API call logs.
    await apiCallLogRepo.save(
      apiCallLogRepo.create({
        method: 'POST',
        path: '/api/messages',
        sessionId: 'sessA',
        callerId: 'key-1',
        statusCode: 200,
        durationMs: 12,
      }),
    );
    await apiCallLogRepo.save(
      apiCallLogRepo.create({
        method: 'GET',
        path: '/api/status',
        sessionId: 'sessB',
        callerId: 'key-1',
        statusCode: 200,
        durationMs: 5,
      }),
    );
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('a key scoped to sessA sees only sessA call rows, never sessB', async () => {
    const { data, total } = await service.findAllApiCallLogs({}, ['sessA']);
    expect(data.map(r => r.sessionId)).toEqual(['sessA']);
    expect(total).toBe(1);
  });

  it('a scoped key with NO sessionId param does not leak other tenants', async () => {
    const { data } = await service.findAllApiCallLogs({}, ['sessA']);
    expect(data.every(r => r.sessionId === 'sessA')).toBe(true);
  });

  it('a scoped key requesting sessB (outside its scope) gets nothing, not sessB rows', async () => {
    const { data, total } = await service.findAllApiCallLogs({ sessionId: 'sessB' }, ['sessA']);
    expect(data).toEqual([]);
    expect(total).toBe(0);
  });

  it('an unrestricted key (null allowlist) still sees all call rows', async () => {
    const { total } = await service.findAllApiCallLogs({}, null);
    expect(total).toBe(2);
  });
});
