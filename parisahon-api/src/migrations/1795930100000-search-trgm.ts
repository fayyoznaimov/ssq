import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Search by a part of a word (LISTS-U2): the search boxes of the lists look for `%text%` (ILIKE) in the name
 * and the e-mail of companies and contacts and in the title of deals. A B-tree index cannot help there; a
 * trigram index (pg_trgm, GIN) can, so the search stays fast when the base grows to tens of thousands.
 *
 * pg_trgm is a trusted extension (PostgreSQL 13+): the owner of the database (crm_app on prod) may create it
 * without a superuser. The indexes are built CONCURRENTLY, so the tables stay writable meanwhile. As in
 * 1795724000000-key-indexes, the migration steps out of the transaction `typeorm migration:run` opened (mode
 * "all"): it commits what the migrations before it did, builds the indexes, then opens a new transaction in
 * which TypeORM records it. An index a broken earlier run left invalid is built again; running it again
 * changes nothing. The entities declare the indexes (synchronize: false), so TypeORM leaves them alone.
 */
const INDEXES: { name: string; table: string; definition: string }[] = [
  { name: 'IDX_company_name_trgm', table: 'company', definition: 'USING gin ("name" gin_trgm_ops)' },
  { name: 'IDX_company_email_trgm', table: 'company', definition: 'USING gin ("email" gin_trgm_ops)' },
  { name: 'IDX_user_username_trgm', table: 'user', definition: 'USING gin ("username" gin_trgm_ops)' },
  { name: 'IDX_user_email_trgm', table: 'user', definition: 'USING gin ("email" gin_trgm_ops)' },
  { name: 'IDX_deal_label_trgm', table: 'deal', definition: 'USING gin ("label" gin_trgm_ops)' },
];

export class SearchTrgm1795930100000 implements MigrationInterface {
  name = 'SearchTrgm1795930100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    await outsideTransaction(queryRunner, async () => {
      for (const index of INDEXES) await createConcurrently(queryRunner, index);
    });
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await outsideTransaction(queryRunner, async () => {
      for (const index of INDEXES) await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "${index.name}"`);
    });
    // the extension stays: another index or a person may use it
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
