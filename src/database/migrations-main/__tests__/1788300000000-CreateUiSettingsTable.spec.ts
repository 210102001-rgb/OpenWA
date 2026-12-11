import { DataSource } from 'typeorm';
import { CreateUiSettingsTable1788300000000 } from '../1788300000000-CreateUiSettingsTable';

/**
 * The ui-settings migration must create the singleton table whose nullable
 * enabledModules column carries the "null = all modules enabled" default.
 */
describe('CreateUiSettingsTable migration', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('creates ui_settings with a nullable enabledModules column', async () => {
    const qr = ds.createQueryRunner();
    await new CreateUiSettingsTable1788300000000().up(qr);

    const tables = (await qr.query(`SELECT name FROM sqlite_master WHERE type='table'`)) as Array<{ name: string }>;
    expect(tables.map(table => table.name)).toContain('ui_settings');

    await qr.query(`INSERT INTO ui_settings (id) VALUES (1)`);
    const rows = (await qr.query(`SELECT enabledModules FROM ui_settings WHERE id = 1`)) as Array<
      Record<string, unknown>
    >;
    expect(rows[0]).toMatchObject({ enabledModules: null });

    await qr.query(`UPDATE ui_settings SET enabledModules = '["send"]' WHERE id = 1`);
    const updated = (await qr.query(`SELECT enabledModules FROM ui_settings WHERE id = 1`)) as Array<
      Record<string, unknown>
    >;
    expect(updated[0]).toMatchObject({ enabledModules: '["send"]' });

    await qr.release();
  });

  it('is idempotent and down() drops the table', async () => {
    const qr = ds.createQueryRunner();
    const migration = new CreateUiSettingsTable1788300000000();
    await migration.up(qr);
    await expect(migration.up(qr)).resolves.not.toThrow();

    await migration.down(qr);
    const tables = (await qr.query(`SELECT name FROM sqlite_master WHERE type='table'`)) as Array<{ name: string }>;
    expect(tables.map(table => table.name)).not.toContain('ui_settings');

    await qr.release();
  });
});
