import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MAIL-R1: the CRM reads every employee's connected mailbox (email_transporter), not only the shared
 * one. A uid is unique only inside one folder of one mailbox, so a letter now records the mailbox it
 * was copied from: `mail_account` = 0 for the shared mailbox of the server settings (EMAIL_DEFAULT_USER),
 * else the id of the email_transporter row. No foreign key: the letters stay when a mailbox is
 * disconnected. The mail sync indexes get the account in front.
 */
export class MailAccounts1795880000000 implements MigrationInterface {
  name = 'MailAccounts1795880000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "email" ADD COLUMN IF NOT EXISTS "mail_account" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_email_mailbox_uid"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_email_mailbox_sent"`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_email_mailbox_uid" ON "email" ("mail_account", "from_mailbox", "email_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_email_mailbox_sent" ON "email" ("mail_account", "from_mailbox", "sent_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_email_mailbox_uid"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_email_mailbox_sent"`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_email_mailbox_uid" ON "email" ("from_mailbox", "email_id")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_email_mailbox_sent" ON "email" ("from_mailbox", "sent_at")`);
    await queryRunner.query(`ALTER TABLE "email" DROP COLUMN IF EXISTS "mail_account"`);
  }
}
