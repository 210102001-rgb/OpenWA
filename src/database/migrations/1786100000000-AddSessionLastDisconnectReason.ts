import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `sessions.lastDisconnectReason` — the durable, restart-surviving reason for a session's
 * most recent disconnect. The engine-reported reason was previously ephemeral (a log line and an
 * in-memory map at best), which is exactly why "the session is off after the weekend" could not be
 * diagnosed from logs or API alone. Hand-authored because `synchronize` is off on the `data`
 * connection for Postgres.
 */
export class AddSessionLastDisconnectReason1786100000000 implements MigrationInterface {
  name = 'AddSessionLastDisconnectReason1786100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('sessions', 'lastDisconnectReason')) return;
    await queryRunner.query(`ALTER TABLE "sessions" ADD COLUMN "lastDisconnectReason" varchar(255)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('sessions', 'lastDisconnectReason'))) return;
    await queryRunner.query(`ALTER TABLE "sessions" DROP COLUMN "lastDisconnectReason"`);
  }
}
