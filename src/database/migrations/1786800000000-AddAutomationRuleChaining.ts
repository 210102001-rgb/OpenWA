import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `chaining` (Fonnte-style menu config, simple-json text) to `automation_rules` on
 * the DATA connection, where the rules table lives. Hand-authored + idempotent like the
 * other data-connection column adds: the column is probed before adding, on both dialects.
 */
export class AddAutomationRuleChaining1786800000000 implements MigrationInterface {
  name = 'AddAutomationRuleChaining1786800000000';

  private async hasColumn(queryRunner: QueryRunner): Promise<boolean> {
    if (queryRunner.connection.options.type === 'postgres') {
      const rows = (await queryRunner.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'automation_rules' AND column_name = 'chaining'`,
      )) as unknown[];
      return rows.length > 0;
    }
    const rows = (await queryRunner.query(`PRAGMA table_info("automation_rules")`)) as Array<{ name: string }>;
    return rows.some(r => r.name === 'chaining');
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.hasColumn(queryRunner))) {
      await queryRunner.query(`ALTER TABLE "automation_rules" ADD COLUMN "chaining" text NULL`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasColumn(queryRunner)) {
      await queryRunner.query(`ALTER TABLE "automation_rules" DROP COLUMN "chaining"`);
    }
  }
}
