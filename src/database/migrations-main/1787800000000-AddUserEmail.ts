import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * User notification email (main connection): nullable `email` on users plus a unique
 * index. Addresses are stored normalized (trimmed + lowercased by UserService), so the
 * plain unique index enforces case-insensitive uniqueness; SQLite and Postgres both
 * admit any number of NULLs in a unique index, so users without an email never collide.
 */
export class AddUserEmail1787800000000 implements MigrationInterface {
  name = 'AddUserEmail1787800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN "email" varchar(255) NULL`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_users_email" ON "users" ("email")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_users_email"`);
    // SQLite ≥3.35 (bundled with better-sqlite3) supports DROP COLUMN.
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "email"`);
  }
}
