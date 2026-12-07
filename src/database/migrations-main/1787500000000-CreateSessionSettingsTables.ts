import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fonnte-style per-device settings (one lazily-created row per session) and quick replies
 * (canned texts an autoreply rule can reference), on the main connection. Boolean defaults
 * mirror defaultSessionSettings so a row inserted by hand behaves like an absent one.
 */
export class CreateSessionSettingsTables1787500000000 implements MigrationInterface {
  name = 'CreateSessionSettingsTables1787500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "session_settings" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"sessionId" varchar NOT NULL, ` +
        `"autoread" boolean NOT NULL DEFAULT (0), ` +
        `"silentRead" boolean NOT NULL DEFAULT (0), ` +
        `"autoreplyScope" varchar(10) NOT NULL DEFAULT ('both'), ` +
        `"responseSource" varchar(15) NOT NULL DEFAULT ('autoreply'), ` +
        `"webhookOnConnect" boolean NOT NULL DEFAULT (1), ` +
        `"webhookOnStatus" boolean NOT NULL DEFAULT (1), ` +
        `"forwardAttachment" boolean NOT NULL DEFAULT (0), ` +
        `"autodelete" boolean NOT NULL DEFAULT (0), ` +
        `"inboxEnabled" boolean NOT NULL DEFAULT (1), ` +
        `"defaultReplyEnabled" boolean NOT NULL DEFAULT (0), ` +
        `"defaultReplyText" text, ` +
        `"ownerNotificationEnabled" boolean NOT NULL DEFAULT (0), ` +
        `"ownerPhone" varchar(32), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_session_settings_sessionId" ON "session_settings" ("sessionId")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "quick_replies" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"sessionId" varchar NOT NULL, ` +
        `"label" varchar(100) NOT NULL, ` +
        `"text" text NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_quick_replies_session_label" ON "quick_replies" ("sessionId", "label")`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_quick_replies_session" ON "quick_replies" ("sessionId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_quick_replies_session"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_quick_replies_session_label"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "quick_replies"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_session_settings_sessionId"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "session_settings"`);
  }
}
