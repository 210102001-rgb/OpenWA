import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a nullable `userId` column to `api_keys` so an API key can be bound to a user account.
 *
 * When a user is created the system auto-generates a key that follows the user's role + session
 * scope (see UserService.createUser / AuthService.syncUserApiKeyScope). Legacy standalone keys keep
 * `userId` NULL and behave exactly as before.
 */
export class AddApiKeyUserId1785800000000 implements MigrationInterface {
  name = 'AddApiKeyUserId1785800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "api_keys" ADD COLUMN "userId" varchar(36)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_api_keys_userId" ON "api_keys" ("userId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_api_keys_userId"`);
    // SQLite ≥3.35 supports DROP COLUMN; rebuild the table without the column to be safe anyway.
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "api_keys_tmp" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"keyHash" varchar(64) NOT NULL, ` +
        `"keyPrefix" varchar(12) NOT NULL, ` +
        `"role" varchar(20) NOT NULL DEFAULT ('operator'), ` +
        `"allowedIps" text, ` +
        `"allowedSessions" text, ` +
        `"isActive" boolean NOT NULL DEFAULT (1), ` +
        `"expiresAt" datetime, ` +
        `"lastUsedAt" datetime, ` +
        `"usageCount" integer NOT NULL DEFAULT (0), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `INSERT INTO "api_keys_tmp" ("id","name","keyHash","keyPrefix","role","allowedIps","allowedSessions","isActive","expiresAt","lastUsedAt","usageCount","createdAt","updatedAt") SELECT "id","name","keyHash","keyPrefix","role","allowedIps","allowedSessions","isActive","expiresAt","lastUsedAt","usageCount","createdAt","updatedAt" FROM "api_keys"`,
    );
    await queryRunner.query(`DROP TABLE "api_keys"`);
    await queryRunner.query(`ALTER TABLE "api_keys_tmp" RENAME TO "api_keys"`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_api_keys_keyHash" ON "api_keys" ("keyHash")`);
  }
}
