import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fonnte-style Follow Ups: delayed one-shot sends, owner-scoped on the main connection.
 * The (status, dueAt) index backs the scheduler's due scan.
 */
export class CreateFollowUpsTable1787300000000 implements MigrationInterface {
  name = 'CreateFollowUpsTable1787300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "follow_ups" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"sessionId" varchar(36) NOT NULL, ` +
        `"targets" text NOT NULL, ` +
        `"message" text NOT NULL, ` +
        `"delayMinutes" integer NOT NULL, ` +
        `"dueAt" datetime NOT NULL, ` +
        `"status" varchar(16) NOT NULL DEFAULT ('pending'), ` +
        `"batchId" varchar(64), ` +
        `"source" varchar(16) NOT NULL DEFAULT ('standalone'), ` +
        `"sentAt" datetime, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_follow_ups_due" ON "follow_ups" ("status", "dueAt")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_follow_ups_owner" ON "follow_ups" ("ownerId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_follow_ups_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_follow_ups_due"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "follow_ups"`);
  }
}
