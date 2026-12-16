import { BadRequestException } from '@nestjs/common';

/** Anything that runs SQL: the DataSource or the EntityManager of a transaction. */
type Db = { query: (sql: string, params?: unknown[]) => Promise<any> };

/** The staff roles that may lead a client. */
export const RESPONSIBLE_ROLES = ['admin', 'manager', 'agent'];

/**
 * «Ответственный» of a company or a contact: a live employee, or null (nobody). Anything else — a
 * contact, a deleted account, an unknown id — is a 400, so a client is never handed to nobody by mistake.
 */
export async function checkResponsible(
  db: Db,
  id: number | null | undefined,
): Promise<{ id: number; username: string } | null> {
  if (id === null || id === undefined) return null;
  const [row] = await db.query(
    `SELECT id, username FROM "user" WHERE id = $1 AND deleted_at IS NULL AND role = ANY($2)`,
    [Number(id), RESPONSIBLE_ROLES],
  );
  if (!row) throw new BadRequestException('Ответственный — действующий сотрудник');
  return { id: Number(row.id), username: row.username };
}
