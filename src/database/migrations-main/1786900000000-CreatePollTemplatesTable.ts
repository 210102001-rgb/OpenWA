import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Poll templates for the Fonnte-style Send feature: a reusable poll question with 2–12 choices
 * and a single/multiple-select flag, owner-scoped on the main (always-SQLite) connection.
 */
export class CreatePollTemplatesTable1786900000000 implements MigrationInterface {
  name = 'CreatePollTemplatesTable1786900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "poll_templates" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"message" text NOT NULL, ` +
        `"choices" text NOT NULL, ` +
        `"multipleSelect" boolean NOT NULL DEFAULT (0), ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_poll_templates_owner_name" ON "poll_templates" ("ownerId", "name")`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_poll_templates_owner" ON "poll_templates" ("ownerId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_poll_templates_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_poll_templates_owner_name"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "poll_templates"`);
  }
}
