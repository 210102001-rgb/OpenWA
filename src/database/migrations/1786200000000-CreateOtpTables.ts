import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the OTP gateway tables on the DATA connection:
 *   - `otps`: issued OTP codes, their lifecycle status and expiry, scoped by session + chat.
 *   - `otp_requests`: idempotency/anti-replay guard keyed on (sessionId, requestId).
 */
export class CreateOtpTables1786200000000 implements MigrationInterface {
  name = 'CreateOtpTables1786200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The migration ledger lives on both dialects: SQLite (`datetime` + `datetime('now')`) and
    // PostgreSQL (`timestamp` + `NOW()`). Everything else in the DDL below is portable.
    const isPostgres = queryRunner.dataSource.options.type === 'postgres';
    const ts = isPostgres ? 'timestamp' : 'datetime';
    const now = isPostgres ? 'NOW()' : "(datetime('now'))";

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "otps" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"sessionId" varchar NOT NULL, ` +
        `"chatId" varchar(40) NOT NULL, ` +
        `"otp" varchar(8) NOT NULL, ` +
        `"status" integer NOT NULL, ` +
        `"expiresAt" ${ts} NOT NULL, ` +
        `"createdAt" ${ts} NOT NULL DEFAULT (${now}), ` +
        `"updatedAt" ${ts} NOT NULL DEFAULT (${now})` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_otps_session_chat_status" ON "otps" ("sessionId", "chatId", "status")`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "otp_requests" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"sessionId" varchar NOT NULL, ` +
        `"requestId" varchar(128) NOT NULL, ` +
        `"path" varchar(32), ` +
        `"body" text, ` +
        `"ipAddress" varchar(45), ` +
        `"createdAt" ${ts} NOT NULL DEFAULT (${now})` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_otp_requests_session_requestId" ON "otp_requests" ("sessionId", "requestId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_otp_requests_session_requestId"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "otp_requests"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_otps_session_chat_status"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "otps"`);
  }
}
