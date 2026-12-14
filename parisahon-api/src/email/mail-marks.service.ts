import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { RoleEnum, User } from '../user/user.entity';
import { SearchEmailDto } from './dto/search.email.dto';
import { MailboxService } from './mailbox.service';

/**
 * The marks a staff member puts on letters (MAIL-U1): «Отмечено флажком» (their own), «Ответственный» (for
 * everybody), «Напомнить, если не ответят» (a letter we sent); the numbers beside the folders; «Отметить все
 * прочитанными». Only on letters the user may work with.
 */
@Injectable()
export class MailMarksService {
  constructor(
    private dataSource: DataSource,
    private mailbox: MailboxService,
  ) {}

  counters(user: User) {
    return this.mailbox.counters(user);
  }

  readAll(query: SearchEmailDto, user: User) {
    return this.mailbox.readAll(query, user);
  }

  async flag(ids: number[], flagged: boolean, user: User): Promise<{ flagged: number }> {
    const letters = await this.mailbox.accessible(ids, user);
    const list = letters.map((letter) => letter.id);
    if (flagged) {
      await this.dataSource.query(
        `INSERT INTO email_flag (email_id, user_id) SELECT unnest($1::int[]), $2 ON CONFLICT DO NOTHING`,
        [list, user.id],
      );
    } else {
      await this.dataSource.query(`DELETE FROM email_flag WHERE user_id = $2 AND email_id = ANY($1)`, [list, user.id]);
    }
    return { flagged: flagged ? list.length : 0 };
  }

  /** «Ответственный»: a staff member (not a client); null takes it away. They see the letters from now on. */
  async setResponsible(ids: number[], userId: number | null, user: User): Promise<{ responsible: { id: number; username: string } | null }> {
    const letters = await this.mailbox.accessible(ids, user);
    let responsible: { id: number; username: string } | null = null;
    if (userId) {
      const rows: { id: number; username: string }[] = await this.dataSource.query(
        `SELECT id, username FROM "user" WHERE id = $1 AND role <> $2 AND deleted_at IS NULL`,
        [userId, RoleEnum.CTR_AGENT],
      );
      if (!rows.length) throw new BadRequestException('Такого сотрудника нет');
      responsible = { id: Number(rows[0].id), username: rows[0].username };
    }
    await this.dataSource.query(`UPDATE email SET responsible_id = $2 WHERE id = ANY($1)`, [
      letters.map((letter) => letter.id),
      responsible?.id ?? null,
    ]);
    return { responsible };
  }

  /** «Напомнить, если не ответят» on a letter we sent: a task for the user in `days`; null: not to remind. */
  async remind(id: number, days: number | null, user: User): Promise<{ remind_at: Date | null }> {
    const [letter] = await this.mailbox.accessible([id], user);
    if (!letter.outgoing) throw new BadRequestException('Напомнить можно только о письме, которое отправили мы');
    if (!days) {
      await this.dataSource.query(`UPDATE email SET remind_at = NULL, remind_by_id = NULL WHERE id = $1`, [id]);
      return { remind_at: null };
    }
    // UPDATE … RETURNING answers [rows, count]
    const [rows]: [{ remind_at: Date }[], number] = await this.dataSource.query(
      `UPDATE email SET remind_at = now() + make_interval(days => $2), remind_by_id = $3 WHERE id = $1 RETURNING remind_at`,
      [id, days, user.id],
    );
    return { remind_at: rows?.[0]?.remind_at ?? null };
  }

  /** The staff a letter can be given to («Ответственный»). */
  async staff(): Promise<{ id: number; username: string }[]> {
    return this.dataSource.query(
      `SELECT id, username FROM "user" WHERE role <> $1 AND deleted_at IS NULL ORDER BY username`,
      [RoleEnum.CTR_AGENT],
    );
  }
}
