import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tasks and analytics (TA-1):
 *  - IDX_event_dialog_deal: the dialog of a deal (client messages, answers, calls) by time — «Контроль
 *    менеджеров» looks up the message before a client's message and the first answer after it;
 *  - deal_stage.stuck_days: after how many days without anything happening a deal of the stage is
 *    «застряла» (NULL: DEAL_STUCK_DAYS of .env, 7 by default; 0: never).
 * The index on `event` (the biggest table) is built CONCURRENTLY, so the history stays writable meanwhile:
 * as in 1795724000000-key-indexes, the migration steps out of the transaction `typeorm migration:run`
 * opened (mode "all"), builds it, then opens a new one in which TypeORM records the migration. An index a
 * broken earlier run left invalid is built again; running it again changes nothing.
 */
const DIALOG_INDEX = {
  name: 'IDX_event_dialog_deal',
  table: 'event',
  definition: '("deal_id", "created_at", "id") WHERE "type" IN (9, 10, 11, 12, 16)',
};

export class Pulse1795920000000 implements MigrationInterface {
  name = 'Pulse1795920000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "deal_stage" ADD COLUMN IF NOT EXISTS "stuck_days" smallint`);
    await outsideTransaction(queryRunner, () => createConcurrently(queryRunner, DIALOG_INDEX));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "deal_stage" DROP COLUMN IF EXISTS "stuck_days"`);
    await outsideTransaction(queryRunner, async () => {
      await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "${DIALOG_INDEX.name}"`);
    });
  }
}

/** Runs `work` with no transaction open (see above), then gives TypeORM its transaction back. */
async function outsideTransaction(queryRunner: QueryRunner, work: () => Promise<void>): Promise<void> {
  const inTransaction = queryRunner.isTransactionActive;
  if (inTransaction) await queryRunner.commitTransaction();
  try {
    await work();
  } finally {
    if (inTransaction) await queryRunner.startTransaction();
  }
}

async function createConcurrently(
  queryRunner: QueryRunner,
  index: { name: string; table: string; definition: string },
): Promise<void> {
  // a CONCURRENTLY build that failed leaves an invalid index with the name: IF NOT EXISTS would keep it
  const [invalid] = await queryRunner.query(
    `SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE c.relname = $1 AND c.relnamespace = 'public'::regnamespace AND NOT i.indisvalid`,
    [index.name],
  );
  if (invalid) await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "${index.name}"`);
  await queryRunner.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS "${index.name}" ON "${index.table}" ${index.definition}`);
}
