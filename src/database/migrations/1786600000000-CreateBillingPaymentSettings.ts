import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds the single-row `billing_payment_settings` table for the global invoice VA details. */
export class CreateBillingPaymentSettings1786600000000 implements MigrationInterface {
  name = 'CreateBillingPaymentSettings1786600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPostgres = queryRunner.dataSource.options.type === 'postgres';
    const ts = isPostgres ? 'timestamp' : 'datetime';
    const now = isPostgres ? 'NOW()' : "(datetime('now'))";
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "billing_payment_settings" (` +
        `"id" varchar(20) PRIMARY KEY NOT NULL, ` +
        `"vaNumber" varchar(100), ` +
        `"vaBank" varchar(50), ` +
        `"vaName" varchar(100), ` +
        `"vaNote" text, ` +
        `"updatedAt" ${ts} NOT NULL DEFAULT (${now})` +
        `)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_payment_settings"`);
  }
}
