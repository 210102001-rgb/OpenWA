import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Durable send queue + send observability columns:
 * - `messages`: batch link (batch_id/batch_index — the resume key), retry bookkeeping
 *   (send_attempts/last_error/error_code), latency (sent_at/send_duration_ms) and the
 *   per-recipient claim stamp (claimed_at) that keeps two drivers from sending the same
 *   recipient twice.
 * - `message_batches`: failure_reason (why a batch could not be resumed) and the driver
 *   claim (claim_token/claimed_at).
 * Hand-authored because `synchronize` is off for the `data` connection on PostgreSQL.
 * Idempotent: each column/index is probed independently.
 */
export class AddMessageSendTracking1787000000000 implements MigrationInterface {
  name = 'AddMessageSendTracking1787000000000';

  private async hasColumn(queryRunner: QueryRunner, table: string, name: string): Promise<boolean> {
    if (queryRunner.connection.options.type === 'postgres') {
      const rows = (await queryRunner.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = '${table}' AND column_name = '${name}'`,
      )) as unknown[];
      return rows.length > 0;
    }
    const rows = (await queryRunner.query(`PRAGMA table_info("${table}")`)) as Array<{ name: string }>;
    return rows.some(r => r.name === name);
  }

  private async hasIndex(queryRunner: QueryRunner, name: string): Promise<boolean> {
    if (queryRunner.connection.options.type === 'postgres') {
      const rows = (await queryRunner.query(`SELECT 1 FROM pg_indexes WHERE indexname = '${name}'`)) as unknown[];
      return rows.length > 0;
    }
    const rows = (await queryRunner.query(
      `SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = '${name}'`,
    )) as unknown[];
    return rows.length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const timestamp = queryRunner.connection.options.type === 'postgres' ? 'TIMESTAMP' : 'text';
    // messages columns are camelCase (the repo's naming note: message_batches is the
    // lone snake_case table), so the new tracking columns follow suit.
    const messageColumns: Array<[string, string]> = [
      ['batchId', 'varchar NULL'],
      ['batchIndex', 'integer NULL'],
      ['sendAttempts', 'integer NOT NULL DEFAULT 0'],
      ['lastError', 'text NULL'],
      ['errorCode', 'varchar NULL'],
      ['sentAt', `${timestamp} NULL`],
      ['sendDurationMs', 'integer NULL'],
      ['claimedAt', `${timestamp} NULL`],
    ];
    for (const [column, type] of messageColumns) {
      if (!(await this.hasColumn(queryRunner, 'messages', column))) {
        await queryRunner.query(`ALTER TABLE "messages" ADD COLUMN "${column}" ${type}`);
      }
    }
    if (!(await this.hasIndex(queryRunner, 'IDX_messages_batch'))) {
      await queryRunner.query(`CREATE INDEX "IDX_messages_batch" ON "messages" ("batchId", "batchIndex")`);
    }
    const batchColumns: Array<[string, string]> = [
      ['failure_reason', 'text NULL'],
      ['claim_token', 'varchar NULL'],
      ['claimed_at', `${timestamp} NULL`],
    ];
    for (const [column, type] of batchColumns) {
      if (!(await this.hasColumn(queryRunner, 'message_batches', column))) {
        await queryRunner.query(`ALTER TABLE "message_batches" ADD COLUMN "${column}" ${type}`);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasIndex(queryRunner, 'IDX_messages_batch')) {
      await queryRunner.query(`DROP INDEX "IDX_messages_batch"`);
    }
    for (const column of [
      'claimedAt',
      'sendDurationMs',
      'sentAt',
      'errorCode',
      'lastError',
      'sendAttempts',
      'batchIndex',
      'batchId',
    ]) {
      if (await this.hasColumn(queryRunner, 'messages', column)) {
        await queryRunner.query(`ALTER TABLE "messages" DROP COLUMN "${column}"`);
      }
    }
    for (const column of ['claimed_at', 'claim_token', 'failure_reason']) {
      if (await this.hasColumn(queryRunner, 'message_batches', column)) {
        await queryRunner.query(`ALTER TABLE "message_batches" DROP COLUMN "${column}"`);
      }
    }
  }
}
