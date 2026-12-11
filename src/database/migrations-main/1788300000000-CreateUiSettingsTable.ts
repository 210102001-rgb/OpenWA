import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Dashboard module-visibility settings table (main connection): the singleton
 * ui_settings row (id=1). `enabledModules` is simple-json (a JSON array of nav
 * keys); NULL means every module is enabled.
 */
export class CreateUiSettingsTable1788300000000 implements MigrationInterface {
  name = 'CreateUiSettingsTable1788300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "ui_settings" (` +
        `"id" integer PRIMARY KEY NOT NULL, ` +
        `"enabledModules" text NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "ui_settings"`);
  }
}
