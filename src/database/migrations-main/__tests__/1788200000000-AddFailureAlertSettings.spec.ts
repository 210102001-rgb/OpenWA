import { DataSource } from 'typeorm';
import { CreateEmailSettingsTable1787900000000 } from '../1787900000000-CreateEmailSettingsTable';
import { AddFailureAlertSettings1788200000000 } from '../1788200000000-AddFailureAlertSettings';

/**
 * The failure-alert settings migration adds the alert toggle/threshold/window/volume/
 * cooldown columns with the alert OFF by default, idempotently and reversibly.
 */
describe('AddFailureAlertSettings migration', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
    const qr = ds.createQueryRunner();
    await new CreateEmailSettingsTable1787900000000().up(qr);
    await qr.release();
  });

  afterEach(async () => {
    await ds.destroy();
  });

  const columns = async (): Promise<string[]> => {
    const qr = ds.createQueryRunner();
    const rows = (await qr.query(`PRAGMA table_info("email_settings")`)) as Array<{ name: string }>;
    await qr.release();
    return rows.map(r => r.name);
  };

  it('adds the five columns with alert-off defaults; a second up() is a no-op', async () => {
    const qr = ds.createQueryRunner();
    const migration = new AddFailureAlertSettings1788200000000();
    await migration.up(qr);
    await migration.up(qr);

    expect(await columns()).toEqual(
      expect.arrayContaining([
        'failureAlertEnabled',
        'failureAlertThresholdPercent',
        'failureAlertWindowMinutes',
        'failureAlertMinAttempts',
        'failureAlertCooldownMinutes',
      ]),
    );

    const rows = (await qr.query(
      `SELECT failureAlertEnabled, failureAlertThresholdPercent, failureAlertWindowMinutes,
              failureAlertMinAttempts, failureAlertCooldownMinutes FROM email_settings LIMIT 1`,
    )) as Array<Record<string, number>>;
    if (rows.length > 0) {
      expect(rows[0]).toEqual({
        failureAlertEnabled: 0,
        failureAlertThresholdPercent: 20,
        failureAlertWindowMinutes: 60,
        failureAlertMinAttempts: 10,
        failureAlertCooldownMinutes: 60,
      });
    }

    await qr.release();
  });

  it('down() removes every added column', async () => {
    const qr = ds.createQueryRunner();
    const migration = new AddFailureAlertSettings1788200000000();
    await migration.up(qr);
    await migration.down(qr);

    const names = await columns();
    expect(names).not.toContain('failureAlertEnabled');
    expect(names).not.toContain('failureAlertThresholdPercent');
    expect(names).not.toContain('failureAlertWindowMinutes');
    expect(names).not.toContain('failureAlertMinAttempts');
    expect(names).not.toContain('failureAlertCooldownMinutes');

    await qr.release();
  });
});
