import { DataSource } from 'typeorm';
import { AddMessageSendTracking1787000000000 } from '../1787000000000-AddMessageSendTracking';

/**
 * The send-tracking migration adds the durable-queue columns (batch link, retry
 * bookkeeping, latency, claim stamps) to `messages`/`message_batches`. It must be
 * idempotent (probed per column) and reversible.
 */
describe('AddMessageSendTracking migration', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
    await ds.query(`CREATE TABLE "messages" ("id" varchar PRIMARY KEY)`);
    await ds.query(`CREATE TABLE "message_batches" ("id" varchar PRIMARY KEY)`);
  });

  afterEach(async () => {
    await ds.destroy();
  });

  const columns = async (table: string): Promise<string[]> => {
    const qr = ds.createQueryRunner();
    const rows = (await qr.query(`PRAGMA table_info("${table}")`)) as Array<{ name: string }>;
    await qr.release();
    return rows.map(r => r.name);
  };

  it('adds tracking columns and the batch index; a second up() is a no-op', async () => {
    const qr = ds.createQueryRunner();
    const migration = new AddMessageSendTracking1787000000000();
    await migration.up(qr);
    await migration.up(qr);

    expect(await columns('messages')).toEqual(
      expect.arrayContaining([
        'batchId',
        'batchIndex',
        'sendAttempts',
        'lastError',
        'errorCode',
        'sentAt',
        'sendDurationMs',
        'claimedAt',
      ]),
    );
    expect(await columns('message_batches')).toEqual(
      expect.arrayContaining(['failure_reason', 'claim_token', 'claimed_at']),
    );

    const indexes = (await qr.query(
      `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='messages'`,
    )) as Array<{ name: string }>;
    expect(indexes.some(i => i.name === 'IDX_messages_batch')).toBe(true);

    await qr.query(`INSERT INTO messages (id) VALUES ('m1')`);
    const rows = (await qr.query(`SELECT sendAttempts FROM messages WHERE id = 'm1'`)) as Array<{
      sendAttempts: number;
    }>;
    expect(rows[0].sendAttempts).toBe(0);

    await qr.release();
  });

  it('down() removes the index and every added column', async () => {
    const qr = ds.createQueryRunner();
    const migration = new AddMessageSendTracking1787000000000();
    await migration.up(qr);
    await migration.down(qr);

    expect(await columns('messages')).toEqual(['id']);
    expect(await columns('message_batches')).toEqual(['id']);
    const indexes = (await qr.query(
      `SELECT name FROM sqlite_master WHERE type='index' AND name='IDX_messages_batch'`,
    )) as unknown[];
    expect(indexes).toHaveLength(0);

    await qr.release();
  });
});
