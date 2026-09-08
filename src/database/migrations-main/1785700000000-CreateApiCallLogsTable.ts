import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateApiCallLogsTable1785700000000 implements MigrationInterface {
  name = 'CreateApiCallLogsTable1785700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "api_call_logs" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"method" varchar(10) NOT NULL, ` +
        `"path" varchar(500) NOT NULL, ` +
        `"sessionId" varchar(36), ` +
        `"callerId" varchar(100), ` +
        `"callerName" varchar(100), ` +
        `"ipAddress" varchar(45), ` +
        `"requestBody" text, ` +
        `"responseBody" text, ` +
        `"statusCode" integer NOT NULL, ` +
        `"errorMessage" text, ` +
        `"durationMs" integer NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_api_call_logs_path" ON "api_call_logs" ("path")`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_api_call_logs_sessionId" ON "api_call_logs" ("sessionId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_api_call_logs_createdAt" ON "api_call_logs" ("createdAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_api_call_logs_createdAt"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_api_call_logs_sessionId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_api_call_logs_path"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "api_call_logs"`);
  }
}
