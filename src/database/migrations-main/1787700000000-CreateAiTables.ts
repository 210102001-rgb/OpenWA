import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fase 4 AI reply tables (main connection): per-owner provider config (write-only key),
 * knowledge entries, and the usage log. One config per owner.
 */
export class CreateAiTables1787700000000 implements MigrationInterface {
  name = 'CreateAiTables1787700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "ai_provider_configs" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"baseUrl" varchar(2048) NOT NULL, ` +
        `"model" varchar(200) NOT NULL, ` +
        `"apiKey" text NULL, ` +
        `"temperature" float NULL, ` +
        `"maxTokens" integer NULL, ` +
        `"systemPrompt" text NULL, ` +
        `"fallbackText" text NOT NULL DEFAULT ('Maaf, saya belum bisa menjawab pertanyaan itu. Admin kami akan membantu Anda secepatnya.'), ` +
        `"forwardOnFallback" varchar(16) NOT NULL DEFAULT ('none'), ` +
        `"forwardRotatorId" varchar(36) NULL, ` +
        `"historyWindow" integer NOT NULL DEFAULT (10), ` +
        `"timeoutMs" integer NOT NULL DEFAULT (30000), ` +
        `"minScore" float NOT NULL DEFAULT (0.2), ` +
        `"topK" integer NOT NULL DEFAULT (4), ` +
        `"enabled" boolean NOT NULL DEFAULT (1), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_ai_provider_configs_owner" ON "ai_provider_configs" ("ownerId")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "knowledge_entries" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"title" varchar(200) NOT NULL, ` +
        `"content" text NOT NULL, ` +
        `"tags" text NOT NULL DEFAULT ('[]'), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_knowledge_entries_owner" ON "knowledge_entries" ("ownerId")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "ai_usage_logs" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"sessionId" varchar(36) NULL, ` +
        `"chatId" varchar(64) NULL, ` +
        `"latencyMs" integer NOT NULL, ` +
        `"promptTokens" integer NULL, ` +
        `"completionTokens" integer NULL, ` +
        `"retrievedCount" integer NOT NULL DEFAULT (0), ` +
        `"fallbackReason" varchar(20) NOT NULL DEFAULT ('none'), ` +
        `"isTest" boolean NOT NULL DEFAULT (0), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_ai_usage_logs_owner_created" ON "ai_usage_logs" ("ownerId", "createdAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_ai_usage_logs_owner_created"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_usage_logs"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_knowledge_entries_owner"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "knowledge_entries"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_ai_provider_configs_owner"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_provider_configs"`);
  }
}
