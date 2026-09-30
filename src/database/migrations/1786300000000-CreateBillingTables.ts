import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the manual-billing tables on the DATA connection:
 *   - `billing_packages`: admin-maintained packages orderable per session.
 *   - `billing_invoices`: invoices created by ordering a package for a session,
 *     with the package price snapshot frozen on the row. No FK to `sessions`
 *     (varchar `sessionId` + name snapshot) so invoices survive session deletion;
 *     the package FK is SET NULL for the same reason.
 */
export class CreateBillingTables1786300000000 implements MigrationInterface {
  name = 'CreateBillingTables1786300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPostgres = queryRunner.dataSource.options.type === 'postgres';
    const ts = isPostgres ? 'timestamp' : 'datetime';
    const now = isPostgres ? 'NOW()' : "(datetime('now'))";
    const trueVal = isPostgres ? 'TRUE' : '1';

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "billing_packages" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"monthlyPrice" integer NOT NULL, ` +
        `"annualPrice" integer NOT NULL, ` +
        `"currency" varchar(3) NOT NULL DEFAULT ('IDR'), ` +
        `"isActive" boolean NOT NULL DEFAULT (${trueVal}), ` +
        `"createdAt" ${ts} NOT NULL DEFAULT (${now}), ` +
        `"updatedAt" ${ts} NOT NULL DEFAULT (${now}), ` +
        `CONSTRAINT "UQ_billing_packages_name" UNIQUE ("name")` +
        `)`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "billing_invoices" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"invoiceNumber" varchar(32) NOT NULL, ` +
        `"orderScope" varchar(20) NOT NULL DEFAULT ('device'), ` +
        `"sessionId" varchar, ` +
        `"sessionName" varchar(100) NOT NULL, ` +
        `"packageId" varchar, ` +
        `"packageName" varchar(100) NOT NULL, ` +
        `"amount" integer NOT NULL, ` +
        `"currency" varchar(3) NOT NULL DEFAULT ('IDR'), ` +
        `"billingPeriod" varchar(20) NOT NULL, ` +
        `"status" varchar(20) NOT NULL DEFAULT ('unpaid'), ` +
        `"periodStart" ${ts}, ` +
        `"periodEnd" ${ts}, ` +
        `"paidAt" ${ts}, ` +
        `"notes" text, ` +
        `"createdAt" ${ts} NOT NULL DEFAULT (${now}), ` +
        `"updatedAt" ${ts} NOT NULL DEFAULT (${now}), ` +
        `CONSTRAINT "UQ_billing_invoices_number" UNIQUE ("invoiceNumber"), ` +
        `CONSTRAINT "FK_billing_invoices_package" FOREIGN KEY ("packageId") ` +
        `REFERENCES "billing_packages" ("id") ON DELETE SET NULL ON UPDATE NO ACTION` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_billing_invoices_session" ON "billing_invoices" ("sessionId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_billing_invoices_status" ON "billing_invoices" ("status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_billing_invoices_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_billing_invoices_session"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_invoices"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_packages"`);
  }
}
