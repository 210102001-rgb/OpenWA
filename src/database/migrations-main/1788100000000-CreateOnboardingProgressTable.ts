import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Guided-setup progress (main connection): one row per owner holding the explicitly marked
 * checklist step states, the wizard dismissal flag, and the first-completion timestamp.
 * Live-derived step states (ready session, configured email, knowledge entries) are computed
 * at read time and never stored, so this table only records user intent.
 */
export class CreateOnboardingProgressTable1788100000000 implements MigrationInterface {
  name = 'CreateOnboardingProgressTable1788100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "onboarding_progress" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"steps" text NOT NULL DEFAULT ('{}'), ` +
        `"dismissed" boolean NOT NULL DEFAULT (0), ` +
        `"completedAt" datetime NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_onboarding_progress_owner" ON "onboarding_progress" ("ownerId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_onboarding_progress_owner"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "onboarding_progress"`);
  }
}
