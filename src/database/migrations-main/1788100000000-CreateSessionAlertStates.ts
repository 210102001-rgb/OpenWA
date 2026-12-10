import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Creates `session_alert_states` (main connection): the persisted per-session alert
 * state — disconnect-alert cooldowns, deliberate-stop marks, failure-rate cooldowns —
 * that used to live in process memory and vanished on restart. One row per
 * (sessionId, kind); expired mark rows are pruned by the app. Idempotent.
 */
export class CreateSessionAlertStates1788100000000 implements MigrationInterface {
  name = 'CreateSessionAlertStates1788100000000';

  private async hasTable(queryRunner: QueryRunner): Promise<boolean> {
    const rows = (await queryRunner.query(
      `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_alert_states'`,
    )) as unknown[];
    return rows.length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasTable(queryRunner)) return;
    await queryRunner.query(
      `CREATE TABLE "session_alert_states" (
        "id" varchar PRIMARY KEY NOT NULL,
        "sessionId" varchar(64) NOT NULL,
        "kind" varchar(48) NOT NULL,
        "lastAlertAt" text,
        "expiresAt" text,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_session_alert_states_session_kind" ON "session_alert_states" ("sessionId", "kind")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "session_alert_states"`);
  }
}
