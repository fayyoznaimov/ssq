import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Mail as convenient as a mail service (MAIL-U1):
 *  - email_flag: «Отмечено флажком», one staff member's mark on a letter (like email_read);
 *  - email.responsible_id: who answers the letter («Ответственный»); they see it even when it is not theirs;
 *  - email.remind_at, email.remind_by_id: «Напомнить, если не ответят» — a task for the sender at that time
 *    when no answer came by then;
 *  - email_draft.remind_days: the same for a letter set to go later (or within the undo time).
 */
export class MailUi1795910000000 implements MigrationInterface {
  name = 'MailUi1795910000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "email_flag" (
      "email_id" integer NOT NULL,
      "user_id" integer NOT NULL,
      "flagged_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_email_flag" PRIMARY KEY ("email_id", "user_id"),
      CONSTRAINT "FK_email_flag_email" FOREIGN KEY ("email_id") REFERENCES "email"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
      CONSTRAINT "FK_email_flag_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_email_flag_user" ON "email_flag" ("user_id")`);

    await queryRunner.query(`ALTER TABLE "email" ADD COLUMN IF NOT EXISTS "responsible_id" integer`);
    await queryRunner.query(`ALTER TABLE "email" ADD COLUMN IF NOT EXISTS "remind_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "email" ADD COLUMN IF NOT EXISTS "remind_by_id" integer`);
    await queryRunner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_email_responsible') THEN
        ALTER TABLE "email" ADD CONSTRAINT "FK_email_responsible" FOREIGN KEY ("responsible_id")
          REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_email_remind_by') THEN
        ALTER TABLE "email" ADD CONSTRAINT "FK_email_remind_by" FOREIGN KEY ("remind_by_id")
          REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
      END IF;
    END $$`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_email_responsible" ON "email" ("responsible_id") WHERE "responsible_id" IS NOT NULL`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_email_remind_at" ON "email" ("remind_at") WHERE "remind_at" IS NOT NULL`);

    await queryRunner.query(`ALTER TABLE "email_draft" ADD COLUMN IF NOT EXISTS "remind_days" smallint`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "email_draft" DROP COLUMN IF EXISTS "remind_days"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_email_remind_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_email_responsible"`);
    await queryRunner.query(`ALTER TABLE "email" DROP CONSTRAINT IF EXISTS "FK_email_remind_by"`);
    await queryRunner.query(`ALTER TABLE "email" DROP CONSTRAINT IF EXISTS "FK_email_responsible"`);
    await queryRunner.query(`ALTER TABLE "email" DROP COLUMN IF EXISTS "remind_by_id"`);
    await queryRunner.query(`ALTER TABLE "email" DROP COLUMN IF EXISTS "remind_at"`);
    await queryRunner.query(`ALTER TABLE "email" DROP COLUMN IF EXISTS "responsible_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "email_flag"`);
  }
}
