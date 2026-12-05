import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phonebook tables for the Fonnte-style Send feature: named contact groups and contacts with
 * template variables, owner-scoped like the rest of the main (always-SQLite) connection.
 * Deleting a group ungroups its contacts (ON DELETE SET NULL).
 */
export class CreatePhonebookTables1786800000000 implements MigrationInterface {
  name = 'CreatePhonebookTables1786800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "phonebook_groups" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_phonebook_groups_owner_name" ON "phonebook_groups" ("ownerId", "name")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "phonebook_contacts" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"name" varchar(100) NOT NULL DEFAULT (''), ` +
        `"phone" varchar(20) NOT NULL, ` +
        `"variables" text NOT NULL DEFAULT ('{}'), ` +
        `"groupId" varchar(36), ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `CONSTRAINT "FK_phonebook_contacts_group" FOREIGN KEY ("groupId") REFERENCES "phonebook_groups" ("id") ON DELETE SET NULL` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_phonebook_contacts_owner_phone" ON "phonebook_contacts" ("ownerId", "phone")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_phonebook_contacts_group" ON "phonebook_contacts" ("groupId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_phonebook_contacts_owner" ON "phonebook_contacts" ("ownerId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_phonebook_contacts_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_phonebook_contacts_group"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_phonebook_contacts_owner_phone"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "phonebook_contacts"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_phonebook_groups_owner_name"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "phonebook_groups"`);
  }
}
