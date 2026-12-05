import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * In-flight conversation state for the Fonnte multi-step features (chaining menus,
 * submission forms): one row per (sessionId, senderPhone) on the main connection,
 * expired lazily by TTL. `context` is simple-json (text) like every other main-DB JSON.
 */
export class CreateConversationStatesTable1787100000000 implements MigrationInterface {
  name = 'CreateConversationStatesTable1787100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "conversation_states" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"sessionId" varchar(36) NOT NULL, ` +
        `"senderPhone" varchar(32) NOT NULL, ` +
        `"kind" varchar(16) NOT NULL, ` +
        `"refId" varchar(36) NOT NULL, ` +
        `"stepIndex" integer NOT NULL DEFAULT (0), ` +
        `"context" text NOT NULL, ` +
        `"expiresAt" datetime NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_conversation_states_session_sender" ON "conversation_states" ("sessionId", "senderPhone")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_conversation_states_expires" ON "conversation_states" ("expiresAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_conversation_states_expires"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_conversation_states_session_sender"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "conversation_states"`);
  }
}
