import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recurring schedules for the Fonnte-style Send feature: a named period definition
 * (daily/weekly/monthly/annually in a timezone, optional date bounds) plus the unified-send
 * payload it replays, owner-scoped on the main (always-SQLite) connection.
 */
export class CreateRecurringSchedulesTable1787000000000 implements MigrationInterface {
  name = 'CreateRecurringSchedulesTable1787000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "recurring_schedules" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"period" varchar(20) NOT NULL, ` +
        `"daysOfWeek" text, ` +
        `"dayOfMonth" integer, ` +
        `"timeOfDay" varchar(5) NOT NULL, ` +
        `"timezone" varchar(64) NOT NULL DEFAULT ('Asia/Jakarta'), ` +
        `"fromDate" date, ` +
        `"toDate" date, ` +
        `"payload" text NOT NULL, ` +
        `"enabled" boolean NOT NULL DEFAULT (1), ` +
        `"nextRunAt" datetime, ` +
        `"lastRunAt" datetime, ` +
        `"lastBatchIds" text NOT NULL DEFAULT ('[]'), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_recurring_schedules_owner_name" ON "recurring_schedules" ("ownerId", "name")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_recurring_schedules_due" ON "recurring_schedules" ("enabled", "nextRunAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_recurring_schedules_owner" ON "recurring_schedules" ("ownerId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_recurring_schedules_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_recurring_schedules_due"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_recurring_schedules_owner_name"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "recurring_schedules"`);
  }
}
