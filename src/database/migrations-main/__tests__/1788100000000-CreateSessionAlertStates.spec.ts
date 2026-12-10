import { DataSource } from 'typeorm';
import { CreateSessionAlertStates1788100000000 } from '../1788100000000-CreateSessionAlertStates';
import { AddFailureAlertSettings1788200000000 } from '../1788200000000-AddFailureAlertSettings';
import { CreateEmailSettingsTable1787900000000 } from '../1787900000000-CreateEmailSettingsTable';

/**
 * The alert-state table backs persisted cooldowns/marks (one row per session+kind),
 * and the failure-alert settings columns must land with the defaults the service
 * relies on (alert off, 20% / 60min / min 10 / cooldown 60).
 */
describe('session alert state migrations', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('creates session_alert_states with a unique (sessionId, kind) index, idempotently', async () => {
    const qr = ds.createQueryRunner();
    const migration = new CreateSessionAlertStates1788100000000();
    await migration.up(qr);
    await expect(migration.up(qr)).resolves.not.toThrow();

    await qr.query(`INSERT INTO session_alert_states (id, sessionId, kind) VALUES ('a', 's1', 'intentional_mark')`);
    await expect(
      qr.query(`INSERT INTO session_alert_states (id, sessionId, kind) VALUES ('b', 's1', 'intentional_mark')`),
    ).rejects.toThrow();

    await migration.down(qr);
    const tables = (await qr.query(`SELECT name FROM sqlite_master WHERE type='table'`)) as Array<{ name: string }>;
    expect(tables.map(t => t.name)).not.toContain('session_alert_states');
    await qr.release();
  });

  it('adds failure-alert settings with service defaults, idempotently', async () => {
    const qr = ds.createQueryRunner();
    await new CreateEmailSettingsTable1787900000000().up(qr);
    const migration = new AddFailureAlertSettings1788200000000();
    await migration.up(qr);
    await expect(migration.up(qr)).resolves.not.toThrow();

    await qr.query(`INSERT INTO email_settings (id) VALUES (1)`);
    const rows = (await qr.query(
      `SELECT failureAlertEnabled, failureAlertThresholdPercent, failureAlertWindowMinutes,
              failureAlertMinAttempts, failureAlertCooldownMinutes FROM email_settings WHERE id = 1`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      failureAlertEnabled: 0,
      failureAlertThresholdPercent: 20,
      failureAlertWindowMinutes: 60,
      failureAlertMinAttempts: 10,
      failureAlertCooldownMinutes: 60,
    });
    await qr.release();
  });
});
