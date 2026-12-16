import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { SavedView } from './saved-view.entity';
import { CreateSavedViewDto, MAX_PAYLOAD_BYTES, MAX_SAVED_VIEWS, UpdateSavedViewDto } from './dto/saved-view.dto';

/** A set as the pages get it. */
export type SavedViewOut = {
  id: number;
  page: string;
  name: string;
  payload: Record<string, unknown>;
  is_default: boolean;
  created_at: Date;
};

const MAX_ID = 2147483647;

/**
 * «Мои фильтры»: named filter sets of an employee's own, per list. Only the owner sees, changes or deletes a set
 * (another one's is 404, as if it did not exist, whatever the role). The payload is the page's own filter state:
 * stored and given back as it came, only its type and size are checked.
 *
 * A change of the user's sets runs in a transaction under an advisory lock of the user, so two tabs cannot pass
 * the limit or leave two defaults; the unique indexes of the table stay the last guard.
 */
@Injectable()
export class SavedViewService {
  constructor(
    @InjectRepository(SavedView)
    private views: Repository<SavedView>,
    private dataSource: DataSource,
  ) {}

  /** The user's sets of a list, by name. */
  async list(userId: number, page: string): Promise<SavedViewOut[]> {
    const rows = await this.views.find({ where: { user_id: userId, page } });
    rows.sort((a, b) => a.name.localeCompare(b.name, 'ru', { sensitivity: 'base' }) || a.id - b.id);
    return rows.map((row) => this.out(row));
  }

  async create(userId: number, data: CreateSavedViewDto): Promise<SavedViewOut> {
    const name = this.cleanName(data.name);
    const payload = this.checkPayload(data.payload);
    return this.inTransaction(userId, name, async (db) => {
      const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM saved_view WHERE user_id = $1 AND page = $2`, [
        userId,
        data.page,
      ]);
      if (Number(n) >= MAX_SAVED_VIEWS) {
        throw new BadRequestException(`Не больше ${MAX_SAVED_VIEWS} сохранённых фильтров в одном списке: удалите ненужные`);
      }
      await this.checkUnique(db, userId, data.page, name);
      if (data.is_default === true) await this.clearDefault(db, userId, data.page);
      const row = await db
        .getRepository(SavedView)
        .save(Object.assign(new SavedView(), { user_id: userId, page: data.page, name, payload, is_default: data.is_default === true }));
      return this.out(row);
    });
  }

  /** Rename, new filters, «по умолчанию» on (the list's other default goes off) or off. */
  async update(id: number, userId: number, data: UpdateSavedViewDto): Promise<SavedViewOut> {
    const name = data.name != null ? this.cleanName(data.name) : undefined;
    const payload = data.payload != null ? this.checkPayload(data.payload) : undefined;
    return this.inTransaction(userId, name, async (db) => {
      const row = await this.own(db, id, userId);
      if (name !== undefined && name !== row.name) {
        await this.checkUnique(db, userId, row.page, name, row.id);
        row.name = name;
      }
      if (payload !== undefined) row.payload = payload;
      if (data.is_default != null && data.is_default !== row.is_default) {
        if (data.is_default) await this.clearDefault(db, userId, row.page);
        row.is_default = data.is_default;
      }
      await db.getRepository(SavedView).save(row);
      return this.out(row);
    });
  }

  async remove(id: number, userId: number): Promise<void> {
    if (!this.validId(id)) throw this.notFound();
    const result = await this.views.delete({ id, user_id: userId });
    if (!result.affected) throw this.notFound();
  }

  private async inTransaction<T>(userId: number, name: string | undefined, work: (db: EntityManager) => Promise<T>): Promise<T> {
    try {
      return await this.dataSource.transaction(async (db) => {
        await db.query(`SELECT pg_advisory_xact_lock(hashtext('saved_view'), $1)`, [userId]);
        return work(db);
      });
    } catch (error) {
      // a race the lock did not cover (the same name, a second default): the unique indexes said no
      if (error?.driverError?.code === '23505' || error?.code === '23505') {
        throw new BadRequestException(name ? `Фильтр «${name}» уже есть` : 'Фильтр по умолчанию уже выбран: обновите страницу');
      }
      throw error;
    }
  }

  private async own(db: EntityManager, id: number, userId: number): Promise<SavedView> {
    if (!this.validId(id)) throw this.notFound();
    const row = await db.getRepository(SavedView).findOne({ where: { id, user_id: userId } });
    if (!row) throw this.notFound();
    return row;
  }

  private async clearDefault(db: EntityManager, userId: number, page: string): Promise<void> {
    await db.query(`UPDATE saved_view SET is_default = false WHERE user_id = $1 AND page = $2 AND is_default`, [userId, page]);
  }

  /** «Мои горячие» and «мои  горячие» are one name for the user: refused as a duplicate. */
  private async checkUnique(db: EntityManager, userId: number, page: string, name: string, except = 0): Promise<void> {
    const same: unknown[] = await db.query(
      `SELECT 1 FROM saved_view WHERE user_id = $1 AND page = $2 AND lower(name) = lower($3) AND id <> $4 LIMIT 1`,
      [userId, page, name, except],
    );
    if (same.length) throw new BadRequestException(`Фильтр «${name}» уже есть: выберите другое название`);
  }

  private cleanName(name: unknown): string {
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) throw new BadRequestException('Введите название фильтра');
    if (clean.length > 80) throw new BadRequestException('Название фильтра — от 1 до 80 символов');
    return clean;
  }

  private checkPayload(payload: unknown): Record<string, unknown> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('Фильтр должен быть объектом');
    }
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > MAX_PAYLOAD_BYTES) {
      throw new BadRequestException('Фильтр слишком большой: не больше 8 КБ');
    }
    return payload as Record<string, unknown>;
  }

  private validId(id: number): boolean {
    return Number.isInteger(id) && id > 0 && id <= MAX_ID;
  }

  private notFound(): NotFoundException {
    return new NotFoundException('Фильтр не найден');
  }

  private out(row: SavedView): SavedViewOut {
    return {
      id: row.id,
      page: row.page,
      name: row.name,
      payload: row.payload,
      is_default: row.is_default,
      created_at: row.created_at,
    };
  }
}
