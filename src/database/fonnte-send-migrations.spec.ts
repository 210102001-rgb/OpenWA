// NOTE: kept OUT of src/database/migrations/ on purpose — the TypeORM migrations glob
// (`migrations/*{.ts,.js}`) would otherwise load this spec as a migration under ts-node
// (the CLI datasource / start:dev) and crash on `describe`.
import { AddBatchScheduleColumns1786700000000 } from './migrations/1786700000000-AddBatchScheduleColumns';
import { CreatePhonebookTables1786800000000 } from './migrations-main/1786800000000-CreatePhonebookTables';
import { CreatePollTemplatesTable1786900000000 } from './migrations-main/1786900000000-CreatePollTemplatesTable';
import { CreateRecurringSchedulesTable1787000000000 } from './migrations-main/1787000000000-CreateRecurringSchedulesTable';

function makeQueryRunner(type: string, existingColumns: string[] = []) {
  const query = jest.fn((sql: string) => {
    if (sql.startsWith('PRAGMA table_info')) {
      return Promise.resolve(existingColumns.map(name => ({ name })));
    }
    if (sql.includes('information_schema.columns')) {
      const match = /column_name = '([^']+)'/.exec(sql);
      return Promise.resolve(match && existingColumns.includes(match[1]) ? [{ '?column?': 1 }] : []);
    }
    return Promise.resolve(undefined);
  });
  return { connection: { options: { type } }, query };
}

const sqlOf = (qr: ReturnType<typeof makeQueryRunner>): string[] =>
  qr.query.mock.calls.map(call => String((call as unknown[])[0]));

describe('AddBatchScheduleColumns migration', () => {
  const migration = new AddBatchScheduleColumns1786700000000();

  it('adds both schedule columns on SQLite (text timestamp)', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toMatch(/ADD COLUMN "schedule_at" text NULL/);
    expect(sql).toMatch(/ADD COLUMN "schedule_window_minutes" integer NULL/);
  });

  it('uses TIMESTAMP on Postgres', async () => {
    const qr = makeQueryRunner('postgres');
    await migration.up(qr as never);
    expect(sqlOf(qr).join('\n')).toMatch(/ADD COLUMN "schedule_at" TIMESTAMP NULL/);
  });

  it('is idempotent: existing columns are left alone', async () => {
    const qr = makeQueryRunner('sqlite', ['schedule_at', 'schedule_window_minutes']);
    await migration.up(qr as never);
    expect(sqlOf(qr).some(s => s.includes('ADD COLUMN'))).toBe(false);
  });

  it('adds only the missing column', async () => {
    const qr = makeQueryRunner('sqlite', ['schedule_at']);
    await migration.up(qr as never);
    const adds = sqlOf(qr).filter(s => s.includes('ADD COLUMN'));
    expect(adds).toHaveLength(1);
    expect(adds[0]).toContain('schedule_window_minutes');
  });

  it('down() drops both columns when present and is a no-op otherwise', async () => {
    const qr = makeQueryRunner('sqlite', ['schedule_at', 'schedule_window_minutes']);
    await migration.down(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toMatch(/DROP COLUMN "schedule_window_minutes"/);
    expect(sql).toMatch(/DROP COLUMN "schedule_at"/);

    const empty = makeQueryRunner('postgres');
    await migration.down(empty as never);
    expect(sqlOf(empty).some(s => s.includes('DROP COLUMN'))).toBe(false);
  });
});

describe('CreatePhonebookTables migration', () => {
  const migration = new CreatePhonebookTables1786800000000();

  it('creates groups + contacts with owner uniqueness indexes', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "phonebook_groups"');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "phonebook_contacts"');
    expect(sql).toContain('"IDX_phonebook_groups_owner_name"');
    expect(sql).toContain('"IDX_phonebook_contacts_owner_phone"');
    expect(sql).toContain('"IDX_phonebook_contacts_group"');
  });

  it('down() drops indexes and tables', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.down(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('DROP TABLE IF EXISTS "phonebook_contacts"');
    expect(sql).toContain('DROP TABLE IF EXISTS "phonebook_groups"');
  });
});

describe('CreatePollTemplatesTable migration', () => {
  const migration = new CreatePollTemplatesTable1786900000000();

  it('creates the table with the owner+name unique index', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "poll_templates"');
    expect(sql).toContain('"IDX_poll_templates_owner_name"');
    expect(sql).toContain('"IDX_poll_templates_owner"');
  });

  it('down() drops the table', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.down(qr as never);
    expect(sqlOf(qr).join('\n')).toContain('DROP TABLE IF EXISTS "poll_templates"');
  });
});

describe('CreateRecurringSchedulesTable migration', () => {
  const migration = new CreateRecurringSchedulesTable1787000000000();

  it('creates the table with owner uniqueness and the due-scan index', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "recurring_schedules"');
    expect(sql).toContain('"IDX_recurring_schedules_owner_name"');
    expect(sql).toContain('"IDX_recurring_schedules_due"');
    expect(sql).toContain('("enabled", "nextRunAt")');
  });

  it('down() drops the table', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.down(qr as never);
    expect(sqlOf(qr).join('\n')).toContain('DROP TABLE IF EXISTS "recurring_schedules"');
  });
});
