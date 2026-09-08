import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUsersTable1785600000000 implements MigrationInterface {
  name = 'CreateUsersTable1785600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "users" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"username" varchar(100) NOT NULL, ` +
        `"passwordHash" varchar(255) NOT NULL, ` +
        `"displayName" varchar(100), ` +
        `"role" varchar(20) NOT NULL DEFAULT ('operator'), ` +
        `"allowedSessions" text, ` +
        `"allowedIps" text, ` +
        `"isActive" boolean NOT NULL DEFAULT (1), ` +
        `"credentialsUpdatedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_users_username" ON "users" ("username")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_users_username"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
  }
}
