import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds gen_random_uuid()::varchar DEFAULT to billing_packages.id and billing_invoices.id.
 *
 * The CreateBillingTables migration created these columns as varchar PRIMARY KEY
 * without a default, so TypeORM's @PrimaryGeneratedColumn('uuid') fails with
 * "null value in column id violates not-null constraint" because the DB doesn't
 * auto-generate the UUID.
 *
 * This follows the same pattern as AddUuidDefaultsForPostgres (1779235200000).
 */
export class AddBillingUuidDefaults1786400000000 implements MigrationInterface {
  name = 'AddBillingUuidDefaults1786400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.dataSource.options.type !== 'postgres') return;

    // Ensure gen_random_uuid() is available (PostgreSQL 13+ has it natively)
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);

    // Add default to billing_packages.id if not already set
    const pkgHasDefault = await this.columnHasDefault(queryRunner, 'billing_packages', 'id');
    if (!pkgHasDefault) {
      await queryRunner.query(
        `ALTER TABLE "billing_packages" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::varchar`
      );
    }

    // Add default to billing_invoices.id if not already set
    const invHasDefault = await this.columnHasDefault(queryRunner, 'billing_invoices', 'id');
    if (!invHasDefault) {
      await queryRunner.query(
        `ALTER TABLE "billing_invoices" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::varchar`
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.dataSource.options.type !== 'postgres') return;

    await queryRunner.query(
      `ALTER TABLE "billing_invoices" ALTER COLUMN "id" DROP DEFAULT`
    );
    await queryRunner.query(
      `ALTER TABLE "billing_packages" ALTER COLUMN "id" DROP DEFAULT`
    );
  }

  private async columnHasDefault(
    queryRunner: QueryRunner,
    tableName: string,
    columnName: string
  ): Promise<boolean> {
    const result = await queryRunner.query(
      `SELECT column_default IS NOT NULL as has_default
       FROM information_schema.columns
       WHERE table_name = $1 AND column_name = $2`,
      [tableName, columnName]
    );
    return result[0]?.has_default ?? false;
  }
}
