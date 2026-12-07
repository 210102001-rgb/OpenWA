// NOTE: kept OUT of src/database/migrations/ on purpose — the TypeORM migrations glob
// (`migrations/*{.ts,.js}`) would otherwise load this spec as a migration under ts-node
// (the CLI datasource / start:dev) and crash on `describe`.
import { DataSource } from 'typeorm';
import { AddAutomationRuleFase3Columns1786900000000 } from './migrations/1786900000000-AddAutomationRuleFase3Columns';
import { CreateRotatorPoolsTable1787400000000 } from './migrations-main/1787400000000-CreateRotatorPoolsTable';
import { CreateSessionSettingsTables1787500000000 } from './migrations-main/1787500000000-CreateSessionSettingsTables';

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

describe('AddAutomationRuleFase3Columns migration', () => {
  const migration = new AddAutomationRuleFase3Columns1786900000000();

  it('adds all seven columns on SQLite with dialect-safe defaults', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toMatch(/ADD COLUMN "responseType" varchar\(10\) NOT NULL DEFAULT \('text'\)/);
    expect(sql).toMatch(/ADD COLUMN "pollName" varchar\(100\) NULL/);
    expect(sql).toMatch(/ADD COLUMN "pollOptions" text NULL/);
    expect(sql).toMatch(/ADD COLUMN "pollAllowMultipleAnswers" boolean NOT NULL DEFAULT \(0\)/);
    expect(sql).toMatch(/ADD COLUMN "forwardTo" text NULL/);
    expect(sql).toMatch(/ADD COLUMN "forwardRotatorId" varchar\(36\) NULL/);
    expect(sql).toMatch(/ADD COLUMN "quickReplyId" varchar\(36\) NULL/);
  });

  it('uses Postgres boolean/varchar defaults on Postgres', async () => {
    const qr = makeQueryRunner('postgres');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toMatch(/ADD COLUMN "responseType" varchar\(10\) NOT NULL DEFAULT 'text'/);
    expect(sql).toMatch(/ADD COLUMN "pollAllowMultipleAnswers" boolean NOT NULL DEFAULT false/);
  });

  it('is idempotent: existing columns are left alone, missing ones added', async () => {
    const all = [
      'responseType',
      'pollName',
      'pollOptions',
      'pollAllowMultipleAnswers',
      'forwardTo',
      'forwardRotatorId',
      'quickReplyId',
    ];
    const qr = makeQueryRunner('sqlite', all);
    await migration.up(qr as never);
    expect(sqlOf(qr).some(s => s.includes('ADD COLUMN'))).toBe(false);

    const partial = makeQueryRunner('sqlite', ['responseType', 'pollName']);
    await migration.up(partial as never);
    const adds = sqlOf(partial).filter(s => s.includes('ADD COLUMN'));
    expect(adds).toHaveLength(5);
    expect(adds.some(s => s.includes('"responseType"'))).toBe(false);
  });

  it('down() drops the columns when present and is a no-op otherwise', async () => {
    const qr = makeQueryRunner('sqlite', ['responseType', 'quickReplyId']);
    await migration.down(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toMatch(/DROP COLUMN "quickReplyId"/);
    expect(sql).toMatch(/DROP COLUMN "responseType"/);
    expect(sql).not.toMatch(/DROP COLUMN "pollName"/);

    const empty = makeQueryRunner('postgres');
    await migration.down(empty as never);
    expect(sqlOf(empty).some(s => s.includes('DROP COLUMN'))).toBe(false);
  });
});

describe('CreateRotatorPoolsTable migration', () => {
  const migration = new CreateRotatorPoolsTable1787400000000();

  it('creates the table with owner uniqueness and owner indexes', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "rotator_pools"');
    expect(sql).toContain('"IDX_rotator_pools_owner_name"');
    expect(sql).toContain('"IDX_rotator_pools_owner"');
    expect(sql).toContain(`"cycleMode" varchar(10) NOT NULL DEFAULT ('full')`);
    expect(sql).toContain(`"currentWeights" text NOT NULL DEFAULT ('[]')`);
  });

  it('down() drops indexes and table', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.down(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('DROP TABLE IF EXISTS "rotator_pools"');
    expect(sql).toContain('DROP INDEX IF EXISTS "IDX_rotator_pools_owner_name"');
  });
});

describe('CreateSessionSettingsTables migration', () => {
  const migration = new CreateSessionSettingsTables1787500000000();

  it('creates settings + quick replies with their unique indexes and defaults', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.up(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "session_settings"');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "quick_replies"');
    expect(sql).toContain('"IDX_session_settings_sessionId"');
    expect(sql).toContain('"IDX_quick_replies_session_label"');
    expect(sql).toContain('"IDX_quick_replies_session"');
    expect(sql).toContain(`"autoreplyScope" varchar(10) NOT NULL DEFAULT ('both')`);
    expect(sql).toContain(`"webhookOnConnect" boolean NOT NULL DEFAULT (1)`);
    expect(sql).toContain(`"inboxEnabled" boolean NOT NULL DEFAULT (1)`);
    expect(sql).toContain('"ownerPhone" varchar(32)');
  });

  it('down() drops both tables', async () => {
    const qr = makeQueryRunner('sqlite');
    await migration.down(qr as never);
    const sql = sqlOf(qr).join('\n');
    expect(sql).toContain('DROP TABLE IF EXISTS "quick_replies"');
    expect(sql).toContain('DROP TABLE IF EXISTS "session_settings"');
  });
});

// The mock-QR assertions above pin the SQL shape; these run the same migrations against a
// real SQLite database so a syntax/default mistake cannot hide behind the mock.
describe('Fase 3 migrations on a real SQLite database', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('main migrations create usable tables with working defaults and uniqueness', async () => {
    const qr = ds.createQueryRunner();
    await new CreateRotatorPoolsTable1787400000000().up(qr);
    await new CreateSessionSettingsTables1787500000000().up(qr);
    // Idempotent re-run (CREATE ... IF NOT EXISTS).
    await new CreateRotatorPoolsTable1787400000000().up(qr);
    await new CreateSessionSettingsTables1787500000000().up(qr);

    await qr.query(
      `INSERT INTO rotator_pools (id, name, ownerId, entries) VALUES ('p1', 'CS', 'u1', '[{"phone":"62812","weight":1}]')`,
    );
    const pools = (await qr.query(`SELECT cycleMode, currentWeights FROM rotator_pools WHERE id = 'p1'`)) as Array<{
      cycleMode: string;
      currentWeights: string;
    }>;
    expect(pools[0]).toEqual({ cycleMode: 'full', currentWeights: '[]' });
    await expect(
      qr.query(`INSERT INTO rotator_pools (id, name, ownerId, entries) VALUES ('p2', 'CS', 'u1', '[]')`),
    ).rejects.toThrow(/UNIQUE/i);

    await qr.query(`INSERT INTO session_settings (id, sessionId) VALUES ('s1', 'sess-1')`);
    const settings = (await qr.query(
      `SELECT autoreplyScope, responseSource, webhookOnConnect, inboxEnabled, ownerPhone FROM session_settings WHERE id = 's1'`,
    )) as Array<Record<string, unknown>>;
    expect(settings[0]).toMatchObject({
      autoreplyScope: 'both',
      responseSource: 'autoreply',
      webhookOnConnect: 1,
      inboxEnabled: 1,
      ownerPhone: null,
    });
    await expect(qr.query(`INSERT INTO session_settings (id, sessionId) VALUES ('s2', 'sess-1')`)).rejects.toThrow(
      /UNIQUE/i,
    );

    await qr.query(`INSERT INTO quick_replies (id, sessionId, label, text) VALUES ('q1', 'sess-1', 'Harga', 'x')`);
    await expect(
      qr.query(`INSERT INTO quick_replies (id, sessionId, label, text) VALUES ('q2', 'sess-1', 'Harga', 'y')`),
    ).rejects.toThrow(/UNIQUE/i);

    await qr.release();
  });

  it('data migration adds the columns to an existing automation_rules table with row defaults', async () => {
    const qr = ds.createQueryRunner();
    await qr.query(
      `CREATE TABLE "automation_rules" ("id" varchar PRIMARY KEY NOT NULL, "sessionId" varchar NOT NULL, ` +
        `"name" varchar(100) NOT NULL, "enabled" boolean NOT NULL DEFAULT (1), "conditions" text, ` +
        `"replyText" text NOT NULL, "cooldownSeconds" integer NOT NULL DEFAULT (60), "chaining" text, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`,
    );
    await qr.query(
      `INSERT INTO automation_rules (id, sessionId, name, replyText) VALUES ('r1', 'sess-1', 'old', 'hi')`,
    );

    const migration = new AddAutomationRuleFase3Columns1786900000000();
    await migration.up(qr);
    await migration.up(qr); // idempotent

    const rows = (await qr.query(
      `SELECT responseType, pollName, pollOptions, pollAllowMultipleAnswers, forwardTo, forwardRotatorId, quickReplyId FROM automation_rules WHERE id = 'r1'`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toEqual({
      responseType: 'text',
      pollName: null,
      pollOptions: null,
      pollAllowMultipleAnswers: 0,
      forwardTo: null,
      forwardRotatorId: null,
      quickReplyId: null,
    });

    await migration.down(qr);
    const columns = (await qr.query(`PRAGMA table_info("automation_rules")`)) as Array<{ name: string }>;
    expect(columns.map(c => c.name)).not.toContain('responseType');
    expect(columns.map(c => c.name)).toContain('replyText');

    await qr.release();
  });
});
