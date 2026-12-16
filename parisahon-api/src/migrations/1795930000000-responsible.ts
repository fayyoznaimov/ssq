import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Ответственный» of a client: the manager who leads a company (company.responsible_id) or a contact
 * ("user".responsible_id of a ctr_agent row). Until now the lists worked it out from the deals (the
 * responsible of the latest open deal, else of the latest deal), so a client without deals had nobody
 * and a client could not be handed to another manager without moving its deals.
 *
 * Filled once here by the same rule the lists used: the latest deal's responsible, else the employee who
 * created the client (the real clients were imported «authored by their manager»); a contact of a company
 * gets the company's. Only live staff accounts count; a deleted employee leaves the field empty.
 */
const STAFF = `('admin', 'manager', 'agent')`;
const LEAD_ORDER = `ORDER BY (d.closed_at IS NULL) DESC, d.created_at DESC`;

export class Responsible1795930000000 implements MigrationInterface {
  name = 'Responsible1795930000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "company" ADD COLUMN IF NOT EXISTS "responsible_id" integer`);
    await queryRunner.query(
      `ALTER TABLE "company" ADD CONSTRAINT "FK_company_responsible" FOREIGN KEY ("responsible_id") REFERENCES "user"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_company_responsible" ON "company" ("responsible_id") WHERE "deleted_at" IS NULL`,
    );
    await queryRunner.query(`ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "responsible_id" integer`);
    await queryRunner.query(
      `ALTER TABLE "user" ADD CONSTRAINT "FK_user_responsible" FOREIGN KEY ("responsible_id") REFERENCES "user"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_responsible" ON "user" ("responsible_id") WHERE "deleted_at" IS NULL AND "role" = 'ctr_agent'`,
    );

    // companies: the responsible of the latest open deal (its own or of its contacts), else of the latest deal
    await queryRunner.query(`
      UPDATE "company" c SET "responsible_id" = x.agent_id
        FROM (
          SELECT p.company_id, (array_agg(a.id ${LEAD_ORDER}))[1] AS agent_id
            FROM (
              SELECT d.company_id, d.id AS deal_id FROM deal d WHERE d.deleted_at IS NULL AND d.company_id IS NOT NULL
              UNION
              SELECT u.company_id, d.id FROM deal_user du
                JOIN "user" u ON u.id = du."userId"
                JOIN deal d ON d.id = du."dealId"
               WHERE d.deleted_at IS NULL AND u.company_id IS NOT NULL
            ) p
            JOIN deal d ON d.id = p.deal_id
            JOIN "user" a ON a.id = d.agent_id AND a.deleted_at IS NULL AND a.role IN ${STAFF}
           GROUP BY p.company_id
        ) x
       WHERE x.company_id = c.id AND c.responsible_id IS NULL`);
    // ... else the employee who created it
    await queryRunner.query(`
      UPDATE "company" c SET "responsible_id" = c.created_by
        FROM "user" a
       WHERE a.id = c.created_by AND a.deleted_at IS NULL AND a.role IN ${STAFF} AND c.responsible_id IS NULL`);

    // contacts: their company's, else the responsible of their latest deal, else their author
    await queryRunner.query(`
      UPDATE "user" u SET "responsible_id" = c.responsible_id
        FROM "company" c
       WHERE c.id = u.company_id AND u.role = 'ctr_agent' AND u.responsible_id IS NULL AND c.responsible_id IS NOT NULL`);
    await queryRunner.query(`
      UPDATE "user" u SET "responsible_id" = x.agent_id
        FROM (
          SELECT du."userId" AS contact_id, (array_agg(a.id ${LEAD_ORDER}))[1] AS agent_id
            FROM deal_user du
            JOIN deal d ON d.id = du."dealId" AND d.deleted_at IS NULL
            JOIN "user" a ON a.id = d.agent_id AND a.deleted_at IS NULL AND a.role IN ${STAFF}
           GROUP BY du."userId"
        ) x
       WHERE x.contact_id = u.id AND u.role = 'ctr_agent' AND u.responsible_id IS NULL`);
    await queryRunner.query(`
      UPDATE "user" u SET "responsible_id" = u.created_by
        FROM "user" a
       WHERE a.id = u.created_by AND a.deleted_at IS NULL AND a.role IN ${STAFF}
         AND u.role = 'ctr_agent' AND u.responsible_id IS NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_user_responsible"`);
    await queryRunner.query(`ALTER TABLE "user" DROP CONSTRAINT IF EXISTS "FK_user_responsible"`);
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN IF EXISTS "responsible_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_company_responsible"`);
    await queryRunner.query(`ALTER TABLE "company" DROP CONSTRAINT IF EXISTS "FK_company_responsible"`);
    await queryRunner.query(`ALTER TABLE "company" DROP COLUMN IF EXISTS "responsible_id"`);
  }
}
