import { AlertStateService } from './alert-state.service';
import { ALERT_STATE_KINDS, SessionAlertState } from './entities/session-alert-state.entity';

/** Minimal stateful fake honouring the repository calls AlertStateService makes. */
class FakeAlertStateRepo {
  rows: SessionAlertState[] = [];
  private seq = 0;

  create = jest.fn((entity: Partial<SessionAlertState>) => entity as SessionAlertState);
  save = jest.fn((entity: SessionAlertState) => {
    if (!entity.id) entity.id = `state-${++this.seq}`;
    const idx = this.rows.findIndex(r => r.id === entity.id);
    if (idx >= 0) this.rows[idx] = entity;
    else this.rows.push(entity);
    return Promise.resolve(entity);
  });
  findOne = jest.fn(({ where }: { where: { sessionId: string; kind: string } }) =>
    Promise.resolve(this.rows.find(r => r.sessionId === where.sessionId && r.kind === where.kind) ?? null),
  );
  delete = jest.fn((criteria: Record<string, unknown>) => {
    const before = this.rows.length;
    this.rows = this.rows.filter(row => {
      if ('id' in criteria) return row.id !== criteria.id;
      // LessThan FindOperators arrive as objects with _type/_value.
      const lt = (value: unknown): Date | null =>
        value && typeof value === 'object' && (value as { _type?: string })._type === 'lessThan'
          ? ((value as { _value: Date })._value ?? null)
          : null;
      if ('kind' in criteria && row.kind !== criteria.kind) return true;
      if ('expiresAt' in criteria) {
        const bound = lt(criteria.expiresAt);
        return !(bound && row.expiresAt && new Date(row.expiresAt) < bound);
      }
      if ('lastAlertAt' in criteria) {
        const bound = lt(criteria.lastAlertAt);
        return !(bound && row.lastAlertAt && new Date(row.lastAlertAt) < bound);
      }
      return true;
    });
    return Promise.resolve({ affected: before - this.rows.length });
  });
}

describe('AlertStateService (persisted across restarts)', () => {
  it('an intentional mark survives a "restart" (new service, same DB) and is one-shot', async () => {
    const repo = new FakeAlertStateRepo();
    const before = new AlertStateService(repo as never);
    await before.markIntentional('s1', 5 * 60_000);

    const afterRestart = new AlertStateService(repo as never);
    await expect(afterRestart.consumeIntentionalMark('s1')).resolves.toBe(true);
    await expect(afterRestart.consumeIntentionalMark('s1')).resolves.toBe(false); // consumed
  });

  it('an expired intentional mark does not suppress', async () => {
    const repo = new FakeAlertStateRepo();
    const service = new AlertStateService(repo as never);
    const t0 = new Date('2026-12-10T00:00:00Z');
    await service.markIntentional('s1', 60_000, t0);
    await expect(service.consumeIntentionalMark('s1', new Date(t0.getTime() + 61_000))).resolves.toBe(false);
  });

  it('a cooldown stamped before a restart still cools down after it', async () => {
    const repo = new FakeAlertStateRepo();
    const t0 = new Date('2026-12-10T00:00:00Z');
    await new AlertStateService(repo as never).stampAlert('s1', ALERT_STATE_KINDS.DISCONNECT_COOLDOWN, t0);

    const afterRestart = new AlertStateService(repo as never);
    await expect(
      afterRestart.isCoolingDown(
        's1',
        ALERT_STATE_KINDS.DISCONNECT_COOLDOWN,
        15 * 60_000,
        new Date(t0.getTime() + 60_000),
      ),
    ).resolves.toBe(true);
    await expect(
      afterRestart.isCoolingDown(
        's1',
        ALERT_STATE_KINDS.DISCONNECT_COOLDOWN,
        15 * 60_000,
        new Date(t0.getTime() + 16 * 60_000),
      ),
    ).resolves.toBe(false);
  });

  it('cleanupExpired removes expired marks and stale anchors only', async () => {
    const repo = new FakeAlertStateRepo();
    const service = new AlertStateService(repo as never);
    const now = new Date('2026-12-10T12:00:00Z');
    await service.markIntentional('s-old', 1000, new Date(now.getTime() - 60_000)); // expired
    await service.markIntentional('s-live', 60 * 60_000, now); // live
    await service.stampAlert(
      's-ancient',
      ALERT_STATE_KINDS.FAILURE_RATE_COOLDOWN,
      new Date(now.getTime() - 31 * 86400_000),
    );
    await service.stampAlert('s-recent', ALERT_STATE_KINDS.FAILURE_RATE_COOLDOWN, now);

    const removed = await service.cleanupExpired(now);

    expect(removed).toBe(2);
    expect(repo.rows.map(r => r.sessionId).sort()).toEqual(['s-live', 's-recent']);
  });

  it('degrades to no-state without a repository (direct-construction tests)', async () => {
    const service = new AlertStateService(undefined);
    await expect(service.consumeIntentionalMark('s1')).resolves.toBe(false);
    await expect(service.lastAlertAt('s1', ALERT_STATE_KINDS.DISCONNECT_COOLDOWN)).resolves.toBeUndefined();
    await expect(service.cleanupExpired()).resolves.toBe(0);
  });
});
