// NOTE: kept OUT of src/database/migrations-main/ on purpose — the TypeORM migrations
// glob (`migrations-main/*{.ts,.js}`) would otherwise load this spec as a migration
// under ts-node and crash on `describe`.
import { DataSource } from 'typeorm';
import { CreateFlowsTable1787600000000 } from './migrations-main/1787600000000-CreateFlowsTable';
import { CreateAiTables1787700000000 } from './migrations-main/1787700000000-CreateAiTables';

describe('Fase 4 flow/AI main migrations', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:' });
    await ds.initialize();
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('creates the flows table with defaults and indexes, idempotently', async () => {
    const qr = ds.createQueryRunner();
    const migration = new CreateFlowsTable1787600000000();
    await migration.up(qr);
    await migration.up(qr); // CREATE ... IF NOT EXISTS

    await qr.query(
      `INSERT INTO flows (id, ownerId, sessionId, name, definition) VALUES ('f1', 'u1', 'sess-1', 'Menu', '{"nodes":[],"edges":[]}')`,
    );
    const rows = (await qr.query(
      `SELECT enabled, priority, exitKeywords, exitMessage FROM flows WHERE id = 'f1'`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      enabled: 1,
      priority: 0,
      exitKeywords: '["batal","menu"]',
      exitMessage: null,
    });

    await migration.down(qr);
    const tables = (await qr.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'flows'`,
    )) as unknown[];
    expect(tables).toHaveLength(0);
    await qr.release();
  });

  it('creates the AI tables with defaults and the one-config-per-owner unique index', async () => {
    const qr = ds.createQueryRunner();
    const migration = new CreateAiTables1787700000000();
    await migration.up(qr);
    await migration.up(qr);

    await qr.query(
      `INSERT INTO ai_provider_configs (id, ownerId, baseUrl, model) VALUES ('c1', 'u1', 'https://example.com/v1', 'm')`,
    );
    const configs = (await qr.query(
      `SELECT apiKey, forwardOnFallback, historyWindow, timeoutMs, minScore, topK, enabled FROM ai_provider_configs WHERE id = 'c1'`,
    )) as Array<Record<string, unknown>>;
    expect(configs[0]).toMatchObject({
      apiKey: null,
      forwardOnFallback: 'none',
      historyWindow: 10,
      timeoutMs: 30000,
      minScore: 0.2,
      topK: 4,
      enabled: 1,
    });
    await expect(
      qr.query(
        `INSERT INTO ai_provider_configs (id, ownerId, baseUrl, model) VALUES ('c2', 'u1', 'https://example.com/v1', 'm')`,
      ),
    ).rejects.toThrow(/UNIQUE/i);

    await qr.query(`INSERT INTO knowledge_entries (id, ownerId, title, content) VALUES ('k1', 'u1', 'T', 'isi')`);
    const entries = (await qr.query(`SELECT tags FROM knowledge_entries WHERE id = 'k1'`)) as Array<{
      tags: string;
    }>;
    expect(entries[0].tags).toBe('[]');

    await qr.query(`INSERT INTO ai_usage_logs (id, ownerId, latencyMs) VALUES ('l1', 'u1', 12)`);
    const logs = (await qr.query(
      `SELECT retrievedCount, fallbackReason, isTest FROM ai_usage_logs WHERE id = 'l1'`,
    )) as Array<Record<string, unknown>>;
    expect(logs[0]).toMatchObject({ retrievedCount: 0, fallbackReason: 'none', isTest: 0 });

    await migration.down(qr);
    const tables = (await qr.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('ai_provider_configs', 'knowledge_entries', 'ai_usage_logs')`,
    )) as unknown[];
    expect(tables).toHaveLength(0);
    await qr.release();
  });
});
