import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SMTP sys_pref table (main connection): the singleton email_settings row (id=1).
 * The password column holds the write-only SMTP secret, mirroring how the AI provider
 * key and webhook HMAC secrets are stored.
 */
export class CreateEmailSettingsTable1787900000000 implements MigrationInterface {
  name = 'CreateEmailSettingsTable1787900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "email_settings" (` +
        `"id" integer PRIMARY KEY NOT NULL, ` +
        `"enabled" boolean NOT NULL DEFAULT (0), ` +
        `"host" varchar(255) NULL, ` +
        `"port" integer NOT NULL DEFAULT (587), ` +
        `"secure" boolean NOT NULL DEFAULT (0), ` +
        `"username" varchar(255) NULL, ` +
        `"password" text NULL, ` +
        `"fromName" varchar(255) NULL, ` +
        `"fromAddress" varchar(255) NULL, ` +
        `"alertCooldownMinutes" integer NOT NULL DEFAULT (15), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "email_settings"`);
  }
}
