import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fase 4 flow definitions (main connection): owner-scoped node graphs per session.
 * In-flight run state rides the existing conversation_states table (kind 'flow'),
 * whose varchar kind/context columns need no change.
 */
export class CreateFlowsTable1787600000000 implements MigrationInterface {
  name = 'CreateFlowsTable1787600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "flows" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"sessionId" varchar(36) NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"enabled" boolean NOT NULL DEFAULT (1), ` +
        `"priority" integer NOT NULL DEFAULT (0), ` +
        `"exitKeywords" text NOT NULL DEFAULT ('["batal","menu"]'), ` +
        `"exitMessage" text NULL, ` +
        `"definition" text NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_flows_session_enabled" ON "flows" ("sessionId", "enabled")`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_flows_owner" ON "flows" ("ownerId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_flows_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_flows_session_enabled"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "flows"`);
  }
}
