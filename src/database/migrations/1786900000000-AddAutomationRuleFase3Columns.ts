import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the Fase 3 response/forwarding columns to `automation_rules` on the DATA
 * connection: responseType + poll fields, forwardTo/forwardRotatorId, and
 * quickReplyId. Hand-authored + idempotent like the other data-connection column
 * adds: each column is probed independently on both dialects, and the NOT NULL
 * defaults are dialect-safe constants (existing rows become plain text rules).
 */
export class AddAutomationRuleFase3Columns1786900000000 implements MigrationInterface {
  name = 'AddAutomationRuleFase3Columns1786900000000';

  private async hasColumn(queryRunner: QueryRunner, name: string): Promise<boolean> {
    if (queryRunner.connection.options.type === 'postgres') {
      const rows = (await queryRunner.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'automation_rules' AND column_name = '${name}'`,
      )) as unknown[];
      return rows.length > 0;
    }
    const rows = (await queryRunner.query(`PRAGMA table_info("automation_rules")`)) as Array<{ name: string }>;
    return rows.some(r => r.name === name);
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPostgres = queryRunner.connection.options.type === 'postgres';
    const columns: Array<[string, string]> = [
      ['responseType', isPostgres ? `varchar(10) NOT NULL DEFAULT 'text'` : `varchar(10) NOT NULL DEFAULT ('text')`],
      ['pollName', 'varchar(100) NULL'],
      ['pollOptions', 'text NULL'],
      ['pollAllowMultipleAnswers', isPostgres ? 'boolean NOT NULL DEFAULT false' : 'boolean NOT NULL DEFAULT (0)'],
      ['forwardTo', 'text NULL'],
      ['forwardRotatorId', 'varchar(36) NULL'],
      ['quickReplyId', 'varchar(36) NULL'],
    ];
    for (const [name, definition] of columns) {
      if (!(await this.hasColumn(queryRunner, name))) {
        await queryRunner.query(`ALTER TABLE "automation_rules" ADD COLUMN "${name}" ${definition}`);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const columns = [
      'quickReplyId',
      'forwardRotatorId',
      'forwardTo',
      'pollAllowMultipleAnswers',
      'pollOptions',
      'pollName',
      'responseType',
    ];
    for (const name of columns) {
      if (await this.hasColumn(queryRunner, name)) {
        await queryRunner.query(`ALTER TABLE "automation_rules" DROP COLUMN "${name}"`);
      }
    }
  }
}
