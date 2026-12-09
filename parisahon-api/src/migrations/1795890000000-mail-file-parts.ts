import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MAIL-F2: the attachments of received letters are not copied to the CRM's disk when the mail is read.
 * The file row is made at once (name, size, type: the letter and «Файлы» show it), `mail_part` says which
 * attachment of the letter on the mail server it is («<index>:<md5>»); the content is fetched from the
 * mail server the first time the file is opened (or when it joins a deal), then mail_part is NULL.
 */
export class MailFileParts1795890000000 implements MigrationInterface {
  name = 'MailFileParts1795890000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "file" ADD COLUMN IF NOT EXISTS "mail_part" varchar(80)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_file_mail_part" ON "file" ("path") WHERE "mail_part" IS NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_file_mail_part"`);
    await queryRunner.query(`ALTER TABLE "file" DROP COLUMN IF EXISTS "mail_part"`);
  }
}
