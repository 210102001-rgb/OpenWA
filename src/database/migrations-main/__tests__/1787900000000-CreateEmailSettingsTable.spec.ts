import { DataSource } from 'typeorm';
import { CreateEmailSettingsTable1787900000000 } from '../1787900000000-CreateEmailSettingsTable';

/**
 * The email-settings migration must create the singleton sys_pref table with the
 * defaults the service relies on (disabled, port 587, cooldown 15).
 */
describe('CreateEmailSettingsTable migration', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('creates email_settings with service defaults', async () => {
    const qr = ds.createQueryRunner();
    await new CreateEmailSettingsTable1787900000000().up(qr);

    const tables = (await qr.query(`SELECT name FROM sqlite_master WHERE type='table'`)) as Array<{ name: string }>;
    expect(tables.map(table => table.name)).toContain('email_settings');

    await qr.query(`INSERT INTO email_settings (id) VALUES (1)`);
    const rows = (await qr.query(
      `SELECT enabled, host, port, secure, password, alertCooldownMinutes FROM email_settings WHERE id = 1`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      enabled: 0,
      host: null,
      port: 587,
      secure: 0,
      password: null,
      alertCooldownMinutes: 15,
    });

    await qr.release();
  });

  it('is idempotent and down() drops the table', async () => {
    const qr = ds.createQueryRunner();
    const migration = new CreateEmailSettingsTable1787900000000();
    await migration.up(qr);
    await expect(migration.up(qr)).resolves.not.toThrow();

    await migration.down(qr);
    const tables = (await qr.query(`SELECT name FROM sqlite_master WHERE type='table'`)) as Array<{ name: string }>;
    expect(tables.map(table => table.name)).not.toContain('email_settings');

    await qr.release();
  });
});
