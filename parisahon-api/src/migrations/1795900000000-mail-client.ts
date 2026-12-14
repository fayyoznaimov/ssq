import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Mail as a full mail client (MAIL-C1):
 *  - email.bcc: the Bcc of a letter sent from the CRM (the message itself does not carry it);
 *  - email.archived: «Архив» (out of «Входящие» / «Отправленные»);
 *  - email_draft: drafts and letters set to go later («Отправить позже»), their files on the API's disk;
 *  - mail_folder, mail_folder_letter: folders of a user's own.
 */
export class MailClient1795900000000 implements MigrationInterface {
  name = 'MailClient1795900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "email" ADD COLUMN IF NOT EXISTS "bcc" text`);
    await queryRunner.query(`ALTER TABLE "email" ADD COLUMN IF NOT EXISTS "archived" boolean NOT NULL DEFAULT false`);

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "email_draft" (
      "id" SERIAL NOT NULL,
      "user_id" integer NOT NULL,
      "transporter_id" integer,
      "to" jsonb,
      "cc" jsonb,
      "bcc" jsonb,
      "subject" text NOT NULL DEFAULT '',
      "body" text NOT NULL DEFAULT '',
      "deal_id" integer,
      "reply_to_email_id" integer,
      "forward_of_email_id" integer,
      "forward_file_ids" jsonb,
      "with_signature" boolean NOT NULL DEFAULT true,
      "quote" boolean NOT NULL DEFAULT true,
      "files" jsonb,
      "send_at" TIMESTAMP WITH TIME ZONE,
      "status" character varying(16) NOT NULL DEFAULT 'draft',
      "error" text,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_email_draft" PRIMARY KEY ("id"),
      CONSTRAINT "FK_email_draft_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_email_draft_user" ON "email_draft" ("user_id")`);

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "mail_folder" (
      "id" SERIAL NOT NULL,
      "user_id" integer NOT NULL,
      "name" character varying(80) NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_mail_folder" PRIMARY KEY ("id"),
      CONSTRAINT "FK_mail_folder_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_mail_folder_user" ON "mail_folder" ("user_id")`);

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "mail_folder_letter" (
      "folder_id" integer NOT NULL,
      "email_id" integer NOT NULL,
      CONSTRAINT "PK_mail_folder_letter" PRIMARY KEY ("folder_id", "email_id"),
      CONSTRAINT "FK_mail_folder_letter_folder" FOREIGN KEY ("folder_id") REFERENCES "mail_folder"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
      CONSTRAINT "FK_mail_folder_letter_email" FOREIGN KEY ("email_id") REFERENCES "email"("id") ON DELETE CASCADE ON UPDATE NO ACTION
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_mail_folder_letter_email" ON "mail_folder_letter" ("email_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "mail_folder_letter"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mail_folder"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "email_draft"`);
    await queryRunner.query(`ALTER TABLE "email" DROP COLUMN IF EXISTS "archived"`);
    await queryRunner.query(`ALTER TABLE "email" DROP COLUMN IF EXISTS "bcc"`);
  }
}
