import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Optional hosted logo URL for branded notification email (main connection):
 * nullable `logoUrl` on email_settings. When set (HTTPS), rendered emails
 * reference the hosted image and attach nothing — Gmail's Android app lists
 * even correctly-inline CID images as attachments, so a hosted URL is the
 * only rendering path with no attachment entry at all.
 */
export class AddEmailLogoUrl1788000000000 implements MigrationInterface {
  name = 'AddEmailLogoUrl1788000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "email_settings" ADD COLUMN "logoUrl" varchar(1024) NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // SQLite ≥3.35 (bundled with better-sqlite3) supports DROP COLUMN.
    await queryRunner.query(`ALTER TABLE "email_settings" DROP COLUMN "logoUrl"`);
  }
}
