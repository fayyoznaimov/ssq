import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «Найти фото и мессенджеры» of a contact card (POST /users/:id/messenger-lookup): the lookups of a phone
 * number through the managers' Telegram and WhatsApp (src/messenger/contact-lookup.service.ts). One row per
 * real lookup: the cache (a number is not asked again within MESSENGER_LOOKUP_CACHE_DAYS) and the daily
 * limits per person and per messenger account are read from it. A new table only, no foreign keys (a log
 * of lookups outlives a deleted contact or employee).
 */
export class MessengerLookup1795871500000 implements MigrationInterface {
  name = 'MessengerLookup1795871500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "messenger_lookup" (
        "id" SERIAL NOT NULL,
        "phone" character varying(20) NOT NULL,
        "contact_id" integer,
        "requested_by" integer,
        "forced" boolean NOT NULL DEFAULT false,
        "telegram" jsonb,
        "whatsapp" jsonb,
        "avatar" character varying(255),
        "via_telegram" integer,
        "via_whatsapp" integer,
        "complete" boolean NOT NULL DEFAULT false,
        "note" text,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_messenger_lookup" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_messenger_lookup_phone_created" ON "messenger_lookup" ("phone", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_messenger_lookup_requested_created" ON "messenger_lookup" ("requested_by", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "messenger_lookup"`);
  }
}
