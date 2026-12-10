import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Send failure-rate alert settings on `email_settings` (main connection): the toggle,
 * the failure-percentage threshold, the evaluation window, the minimum attempt volume
 * (so a single failure cannot alert), and the per-session cooldown. Defaults keep the
 * alert OFF until an operator arms it. Idempotent per column.
 */
export class AddFailureAlertSettings1788200000000 implements MigrationInterface {
  name = 'AddFailureAlertSettings1788200000000';

  private async hasColumn(queryRunner: QueryRunner, name: string): Promise<boolean> {
    const rows = (await queryRunner.query(`PRAGMA table_info("email_settings")`)) as Array<{ name: string }>;
    return rows.some(r => r.name === name);
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const columns: Array<[string, string]> = [
      ['failureAlertEnabled', 'boolean NOT NULL DEFAULT 0'],
      ['failureAlertThresholdPercent', 'integer NOT NULL DEFAULT 20'],
      ['failureAlertWindowMinutes', 'integer NOT NULL DEFAULT 60'],
      ['failureAlertMinAttempts', 'integer NOT NULL DEFAULT 10'],
      ['failureAlertCooldownMinutes', 'integer NOT NULL DEFAULT 60'],
    ];
    for (const [column, type] of columns) {
      if (!(await this.hasColumn(queryRunner, column))) {
        await queryRunner.query(`ALTER TABLE "email_settings" ADD COLUMN "${column}" ${type}`);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const column of [
      'failureAlertCooldownMinutes',
      'failureAlertMinAttempts',
      'failureAlertWindowMinutes',
      'failureAlertThresholdPercent',
      'failureAlertEnabled',
    ]) {
      if (await this.hasColumn(queryRunner, column)) {
        await queryRunner.query(`ALTER TABLE "email_settings" DROP COLUMN "${column}"`);
      }
    }
  }
}
