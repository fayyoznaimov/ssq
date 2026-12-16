import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Мои фильтры» of the lists (src/saved-view): named filter sets of an employee's own, per list. A name is unique
 * per employee and list; at most one set per employee and list is «по умолчанию» (a partial unique index). The
 * sets go with their employee (ON DELETE CASCADE): they are a personal setting, not business data.
 */
export class SavedViews1795950000000 implements MigrationInterface {
  name = 'SavedViews1795950000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "saved_view" (
        "id" SERIAL NOT NULL,
        "user_id" integer NOT NULL,
        "page" character varying(40) NOT NULL,
        "name" character varying(80) NOT NULL,
        "payload" jsonb NOT NULL,
        "is_default" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_saved_view" PRIMARY KEY ("id"),
        CONSTRAINT "FK_saved_view_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    // the user's sets of a list by name; it also serves the foreign key (user_id first)
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_saved_view_user_page_name" ON "saved_view" ("user_id", "page", "name")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_saved_view_default" ON "saved_view" ("user_id", "page") WHERE "is_default"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "saved_view"`);
  }
}
