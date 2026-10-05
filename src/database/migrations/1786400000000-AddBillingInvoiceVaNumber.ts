import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds the admin-entered VA number column on `billing_invoices`. */
export class AddBillingInvoiceVaNumber1786400000000 implements MigrationInterface {
  name = 'AddBillingInvoiceVaNumber1786400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "billing_invoices" ADD COLUMN "vaNumber" varchar(100)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // SQLite has no DROP COLUMN before 3.35; rebuild is overkill for a down migration.
    await queryRunner.query(`ALTER TABLE "billing_invoices" DROP COLUMN "vaNumber"`);
  }
}
