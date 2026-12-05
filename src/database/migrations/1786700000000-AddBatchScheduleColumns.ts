import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `schedule_at` and `schedule_window_minutes` to `message_batches` for Fonnte-style
 * scheduled bulk sends: a batch created with a future scheduleAt parks in status 'scheduled'
 * until due, and the window spreads its sends across [scheduleAt, scheduleAt + window].
 * `schedule_at` mirrors `started_at`'s storage (TIMESTAMP on Postgres, ISO text on SQLite via
 * DateTransformer). Hand-authored because `synchronize` is off for the `data` connection on
 * PostgreSQL. Idempotent: each column is probed independently.
 */
export class AddBatchScheduleColumns1786700000000 implements MigrationInterface {
  name = 'AddBatchScheduleColumns1786700000000';

  private async hasColumn(queryRunner: QueryRunner, name: string): Promise<boolean> {
    if (queryRunner.connection.options.type === 'postgres') {
      const rows = (await queryRunner.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'message_batches' AND column_name = '${name}'`,
      )) as unknown[];
      return rows.length > 0;
    }
    const rows = (await queryRunner.query(`PRAGMA table_info("message_batches")`)) as Array<{ name: string }>;
    return rows.some(r => r.name === name);
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const timestamp = queryRunner.connection.options.type === 'postgres' ? 'TIMESTAMP' : 'text';
    if (!(await this.hasColumn(queryRunner, 'schedule_at'))) {
      await queryRunner.query(`ALTER TABLE "message_batches" ADD COLUMN "schedule_at" ${timestamp} NULL`);
    }
    if (!(await this.hasColumn(queryRunner, 'schedule_window_minutes'))) {
      await queryRunner.query(`ALTER TABLE "message_batches" ADD COLUMN "schedule_window_minutes" integer NULL`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const column of ['schedule_window_minutes', 'schedule_at']) {
      if (await this.hasColumn(queryRunner, column)) {
        await queryRunner.query(`ALTER TABLE "message_batches" DROP COLUMN "${column}"`);
      }
    }
  }
}
