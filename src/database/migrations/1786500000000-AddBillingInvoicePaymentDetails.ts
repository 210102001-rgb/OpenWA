import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds bank / account name / note columns for the admin-entered payment VA on `billing_invoices`. */
export class AddBillingInvoicePaymentDetails1786500000000 implements MigrationInterface {
  name = 'AddBillingInvoicePaymentDetails1786500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "billing_invoices" ADD COLUMN "vaBank" varchar(50)`);
    await queryRunner.query(`ALTER TABLE "billing_invoices" ADD COLUMN "vaName" varchar(100)`);
    await queryRunner.query(`ALTER TABLE "billing_invoices" ADD COLUMN "vaNote" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "billing_invoices" DROP COLUMN "vaNote"`);
    await queryRunner.query(`ALTER TABLE "billing_invoices" DROP COLUMN "vaName"`);
    await queryRunner.query(`ALTER TABLE "billing_invoices" DROP COLUMN "vaBank"`);
  }
}
