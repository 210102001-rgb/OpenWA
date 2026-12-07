import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fonnte-style recipient rotator pools (weighted phone lists autoreply forwarding draws
 * from), owner-scoped on the main connection. Entries/currentWeights are simple-json
 * (text), matching the other main-DB JSON columns. One pool name per owner.
 */
export class CreateRotatorPoolsTable1787400000000 implements MigrationInterface {
  name = 'CreateRotatorPoolsTable1787400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "rotator_pools" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"entries" text NOT NULL, ` +
        `"cycleMode" varchar(10) NOT NULL DEFAULT ('full'), ` +
        `"currentWeights" text NOT NULL DEFAULT ('[]'), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_rotator_pools_owner_name" ON "rotator_pools" ("ownerId", "name")`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_rotator_pools_owner" ON "rotator_pools" ("ownerId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_rotator_pools_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_rotator_pools_owner_name"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "rotator_pools"`);
  }
}
