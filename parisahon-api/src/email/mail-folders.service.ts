import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { User } from '../user/user.entity';
import { MailFolder } from './mail-folder.entity';
import { MailboxService } from './mailbox.service';

const MAX_FOLDERS = 100;

/**
 * «Мои папки»: folders of the user's own in Mail. A letter put into one stays in «Входящие» too (like a
 * label); only letters the user may read go in, and only the owner sees the folder.
 */
@Injectable()
export class MailFoldersService {
  constructor(
    @InjectRepository(MailFolder)
    private folders: Repository<MailFolder>,
    private dataSource: DataSource,
    private mailbox: MailboxService,
  ) {}

  /** The user's folders by name, with the number of letters in each (those not deleted). */
  async list(user: User): Promise<{ id: number; name: string; count: number }[]> {
    const rows: { id: number; name: string; count: string }[] = await this.dataSource.query(
      `SELECT f.id, f.name,
              (SELECT count(*) FROM mail_folder_letter fl JOIN email e ON e.id = fl.email_id AND e.deleted_at IS NULL
                WHERE fl.folder_id = f.id) AS count
         FROM mail_folder f WHERE f.user_id = $1 ORDER BY lower(f.name), f.id`,
      [user.id],
    );
    return rows.map((row) => ({ id: Number(row.id), name: row.name, count: Number(row.count) }));
  }

  async create(user: User, name: string): Promise<MailFolder> {
    const clean = await this.checkName(user, name);
    const count = await this.folders.count({ where: { user_id: user.id } });
    if (count >= MAX_FOLDERS) throw new BadRequestException(`Не больше ${MAX_FOLDERS} папок`);
    return this.folders.save(Object.assign(new MailFolder(), { user_id: user.id, name: clean }));
  }

  async rename(id: number, user: User, name: string): Promise<MailFolder> {
    const folder = await this.own(id, user);
    folder.name = await this.checkName(user, name, folder.id);
    return this.folders.save(folder);
  }

  /** The folder goes; its letters stay where they are. */
  async remove(id: number, user: User): Promise<void> {
    const folder = await this.own(id, user);
    await this.folders.delete(folder.id);
  }

  /** Puts letters the user may read into the folder (one they may not: 403, nothing is put). */
  async addLetters(id: number, user: User, ids: number[]): Promise<{ added: number }> {
    const folder = await this.own(id, user);
    const letters = await this.mailbox.accessibleLetters(ids, user);
    if (!letters.length) return { added: 0 };
    const rows: unknown[] = await this.dataSource.query(
      `INSERT INTO mail_folder_letter (folder_id, email_id) SELECT $1, unnest($2::int[])
       ON CONFLICT DO NOTHING RETURNING email_id`,
      [folder.id, letters.map((l) => l.id)],
    );
    return { added: rows.length };
  }

  async removeLetters(id: number, user: User, ids: number[]): Promise<{ removed: number }> {
    const folder = await this.own(id, user);
    // TypeORM gives a DELETE as [rows, count]
    const [, count]: [unknown[], number] = await this.dataSource.query(
      `DELETE FROM mail_folder_letter WHERE folder_id = $1 AND email_id = ANY($2::int[])`,
      [folder.id, ids.map(Number)],
    );
    return { removed: Number(count) || 0 };
  }

  /** The user's folders each letter is in (for the letter page: «В папках: …»). */
  async foldersOf(emailId: number, user: User): Promise<{ id: number; name: string }[]> {
    const rows: { id: number; name: string }[] = await this.dataSource.query(
      `SELECT f.id, f.name FROM mail_folder f JOIN mail_folder_letter fl ON fl.folder_id = f.id
        WHERE f.user_id = $1 AND fl.email_id = $2 ORDER BY lower(f.name)`,
      [user.id, emailId],
    );
    return rows.map((row) => ({ id: Number(row.id), name: row.name }));
  }

  private async own(id: number, user: User): Promise<MailFolder> {
    const folder = await this.folders.findOne({ where: { id, user_id: user.id } });
    if (!folder) throw new NotFoundException('Папка не найдена');
    return folder;
  }

  private async checkName(user: User, name: string, except?: number): Promise<string> {
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) throw new BadRequestException('Введите название папки');
    const same: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM mail_folder WHERE user_id = $1 AND lower(name) = lower($2) AND id <> $3 LIMIT 1`,
      [user.id, clean, except ?? 0],
    );
    if (same.length) throw new BadRequestException(`Папка «${clean}» уже есть`);
    return clean;
  }
}
