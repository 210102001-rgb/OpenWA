import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fonnte-style Submission forms and their completed responses, owner-scoped on the main
 * connection. Questions/answers/admin numbers are simple-json (text), matching the other
 * main-DB JSON columns.
 */
export class CreateSubmissionTables1787200000000 implements MigrationInterface {
  name = 'CreateSubmissionTables1787200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "submission_forms" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"ownerId" varchar(36) NOT NULL, ` +
        `"sessionId" varchar(36) NOT NULL, ` +
        `"name" varchar(100) NOT NULL, ` +
        `"keyword" varchar(100) NOT NULL, ` +
        `"matchLogic" varchar(16) NOT NULL DEFAULT ('exact'), ` +
        `"opening" text NOT NULL, ` +
        `"questions" text NOT NULL, ` +
        `"closing" text NOT NULL, ` +
        `"cancelMessage" text NOT NULL, ` +
        `"cancelKeyword" varchar(50) NOT NULL DEFAULT ('batal'), ` +
        `"adminNumbers" text NOT NULL, ` +
        `"webhookUrl" varchar(2048), ` +
        `"saveToGroupId" varchar(36), ` +
        `"enabled" boolean NOT NULL DEFAULT (1), ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
        `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_submission_forms_session" ON "submission_forms" ("sessionId", "enabled")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_submission_forms_owner" ON "submission_forms" ("ownerId")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "submission_responses" (` +
        `"id" varchar PRIMARY KEY NOT NULL, ` +
        `"formId" varchar(36) NOT NULL, ` +
        `"sessionId" varchar(36) NOT NULL, ` +
        `"senderPhone" varchar(32) NOT NULL, ` +
        `"senderName" varchar(100), ` +
        `"answers" text NOT NULL, ` +
        `"completedAt" datetime NOT NULL, ` +
        `"createdAt" datetime NOT NULL DEFAULT (datetime('now'))` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_submission_responses_form" ON "submission_responses" ("formId", "completedAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_submission_responses_form"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "submission_responses"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_submission_forms_owner"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_submission_forms_session"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "submission_forms"`);
  }
}
