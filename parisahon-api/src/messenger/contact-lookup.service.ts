import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Not, Repository } from 'typeorm';
import { AuthUser } from '../auth/auth.guard';
import { RoleEnum, User } from '../user/user.entity';
import { UserFiller } from '../user/user.filler.entity';
import { Filler, FillableTablesEnum } from '../filler/filler.entity';
import { normalizePhone, phoneDigits, samePhone } from '../helper/phone';
import { AuditContext } from '../audit/audit-context';
import { ContactLookup, TelegramFound, WhatsAppFound } from './contact-lookup.entity';
import { MessengerHealthService, ServiceSession } from './messenger-health.service';
import {
  callService,
  ServiceUnreachable,
  telegramServiceConfigured,
  telegramServiceHeaders,
  telegramServiceUrl,
  whatsappServiceConfigured,
  whatsappServiceHeaders,
  whatsappServiceUrl,
} from './messenger-services';

/** The answer of POST /users/:id/messenger-lookup (the contract with the contact card). */
export interface MessengerLookupAnswer {
  phone: string;
  /** the photo found (a file of the uploads folder; the API's FileLinkInterceptor signs it) */
  avatar: string | null;
  telegram: { found: boolean; username: string | null; link: string | null };
  whatsapp: { found: boolean; link: string | null };
  checked_at: string;
  via: { telegram: string | null; whatsapp: string | null };
  /** what went wrong or was not checked, in Russian; null when both messengers answered */
  note: string | null;
  /** answered from a lookup of the last MESSENGER_LOOKUP_CACHE_DAYS, nothing was asked */
  cached: boolean;
  /** what was written to the contact: avatar, tg_id, wa_id, telegram_field */
  updated: string[];
}

export interface MessengerLookupRequest {
  phone?: string;
  force?: boolean;
}

/** The names the custom field of a contact's Telegram may have (compared trimmed, in lower case). */
const TELEGRAM_FIELDS = ['telegram', 'телеграм', 'телеграмм', 'tg', 'тг'];
/** A bare name in the uploads folder, as the services save photos (FileLink accepts the same). */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{9,254}$/;
const PHONE = /^\+\d{7,15}$/;
const DAY_MS = 24 * 3600 * 1000;

function envNumber(name: string, fallback: number): number {
  const raw = (process.env[name] ?? '').trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** One messenger of one lookup: what it said, which account asked, and why it did not answer. */
interface ChannelOutcome<T> {
  result: T | null;
  via: number | null;
  photo: string | null;
  note: string | null;
  /** asked and answered, or nobody has this messenger connected: the lookup need not be repeated for it */
  settled: boolean;
}

/**
 * «Найти фото и мессенджеры» of a contact card (item 5 of the owner's feedback): by the contact's phone,
 * is there a Telegram and a WhatsApp, the username and the profile photo.
 *
 * Which account asks: the caller's own connected Telegram / WhatsApp first; without it the account of
 * MESSENGER_LOOKUP_FALLBACK_USER (1, the admin) — per messenger, so a manager with only WhatsApp still gets
 * Telegram through the admin. Telegram is asked with "forget": the number is imported into that account's
 * address book only for the lookup and deleted right after (a number that is a contact there already is
 * only read), so nobody's Telegram fills up with clients of others. WhatsApp is asked with onWhatsApp and the
 * profile picture (the service spaces and caps these, RESOLVE_GAP_MS / RESOLVE_PER_HOUR).
 *
 * Limits (env): MESSENGER_LOOKUP_USER_PER_DAY (30) real lookups per person in 24 hours (429 after),
 * MESSENGER_LOOKUP_ACCOUNT_PER_DAY (100) per messenger account (that messenger is skipped with a note) —
 * Telegram restricts accounts that import many numbers. A number looked up within
 * MESSENGER_LOOKUP_CACHE_DAYS (7) is answered from that lookup (no limit used) unless `force`.
 *
 * Side effects (only into empty places, never over what a person entered): the contact's avatar, tg_id,
 * wa_id (unless another contact has that Telegram / WhatsApp already — a possible duplicate, left to people)
 * and the custom field «Telegram» (@username). Written with the repositories, so the journal (src/audit)
 * shows them in the contact's «История» under the person who pressed the button (source_ref
 * "messenger-lookup"). Errors are Russian notes or 4xx/503 answers, never a 500.
 */
@Injectable()
export class ContactLookupService {
  private readonly logger = new Logger(ContactLookupService.name);
  /** the same number asked twice at once (two clicks, two contacts with one phone): one lookup */
  private readonly running = new Map<string, Promise<ContactLookup>>();

  constructor(
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(UserFiller) private userFillers: Repository<UserFiller>,
    @InjectRepository(Filler) private fillers: Repository<Filler>,
    @InjectRepository(ContactLookup) private lookups: Repository<ContactLookup>,
    private health: MessengerHealthService,
  ) {}

  static cacheDays(): number {
    return envNumber('MESSENGER_LOOKUP_CACHE_DAYS', 7);
  }

  static userPerDay(): number {
    return envNumber('MESSENGER_LOOKUP_USER_PER_DAY', 30);
  }

  static accountPerDay(): number {
    return envNumber('MESSENGER_LOOKUP_ACCOUNT_PER_DAY', 100);
  }

  static fallbackUser(): number {
    return envNumber('MESSENGER_LOOKUP_FALLBACK_USER', 1);
  }

  async lookup(me: AuthUser, contactId: number, body: MessengerLookupRequest): Promise<MessengerLookupAnswer> {
    try {
      return await this.run(me, contactId, body ?? {});
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(`lookup of contact ${contactId}: ${(error as Error)?.stack ?? error}`);
      throw new ServiceUnavailableException('Не удалось выполнить поиск по номеру, повторите позже');
    }
  }

  private async run(me: AuthUser, contactId: number, body: MessengerLookupRequest): Promise<MessengerLookupAnswer> {
    const contact = await this.users.findOne({ where: { id: contactId } });
    if (!contact) throw new NotFoundException('Контакт не найден');
    if (contact.role !== RoleEnum.CTR_AGENT) {
      throw new BadRequestException('Поиск фото и мессенджеров — только для контактов клиентов');
    }
    const values = await this.userFillers.find({ where: { user: { id: contact.id } }, relations: ['filler'] });
    const phone = this.phoneOf(contact, values, body.phone);
    const force = body.force === true;

    let row: ContactLookup | null = null;
    let cached = false;
    if (!force) {
      const cutoff = new Date(Date.now() - ContactLookupService.cacheDays() * DAY_MS);
      row = await this.lookups.findOne({
        where: { phone, complete: true, created_at: MoreThan(cutoff) },
        order: { id: 'DESC' },
      });
      cached = Boolean(row);
    }
    if (!row) {
      let pending = this.running.get(phone);
      if (!pending) {
        pending = this.ask(me, contact, phone, force).finally(() => this.running.delete(phone));
        this.running.set(phone, pending);
      }
      row = await pending;
    }
    const updated = await this.apply(contact, values, row);
    return this.answer(row, cached, updated);
  }

  /** The number to look up: the one asked for (it must be one of the contact's numbers), else the contact's phone. */
  private phoneOf(contact: User, values: UserFiller[], asked: unknown): string {
    if (asked !== undefined && asked !== null && String(asked).trim()) {
      const phone = normalizePhone(String(asked));
      if (!phone || !PHONE.test(phone)) {
        throw new BadRequestException('Номер не похож на телефон: нужен формат +998901234567');
      }
      const own = [contact.phone, ...values.map((v) => v.value)];
      if (!own.some((value) => samePhone(value, phone))) {
        throw new BadRequestException('Этот номер не записан у контакта: сначала сохраните его в карточке');
      }
      return phone;
    }
    const phone = normalizePhone(contact.phone);
    if (!phone) throw new BadRequestException('У контакта нет телефона: впишите номер и повторите');
    if (!PHONE.test(phone)) {
      throw new BadRequestException(`Телефон контакта «${phone}» не похож на номер: нужен формат +998901234567`);
    }
    return phone;
  }

  // ------------------------------------------------------------------ asking the services

  private async ask(me: AuthUser, contact: User, phone: string, force: boolean): Promise<ContactLookup> {
    const since = new Date(Date.now() - DAY_MS);
    const mine = await this.lookups.count({ where: { requested_by: me.sub, created_at: MoreThan(since) } });
    const perDay = ContactLookupService.userPerDay();
    if (mine >= perDay) {
      throw new HttpException(
        { statusCode: 429, message: `Лимит поиска по номерам на сегодня исчерпан (${perDay} в сутки), повторите завтра` },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const [tgSessions, waSessions] = await Promise.all([this.health.telegramSessions(), this.health.whatsappSessions()]);
    const tgVia = this.accountOf(tgSessions, me.sub);
    const waVia = this.accountOf(waSessions, me.sub);
    const tgDown = telegramServiceConfigured() && tgSessions === null;
    const waDown = whatsappServiceConfigured() && waSessions === null;

    if (tgVia === null && waVia === null) {
      if (tgDown || waDown) {
        throw new ServiceUnavailableException(
          tgDown && waDown
            ? 'Сервисы Telegram и WhatsApp не отвечают, повторите позже'
            : tgDown
              ? 'Сервис Telegram не отвечает, а WhatsApp не подключён ни у вас, ни у администратора'
              : 'Сервис WhatsApp не отвечает, а Telegram не подключён ни у вас, ни у администратора',
        );
      }
      if (!telegramServiceConfigured() && !whatsappServiceConfigured()) {
        throw new ServiceUnavailableException('Telegram и WhatsApp не подключены к CRM на этом сервере');
      }
      throw new ConflictException(
        'Ни у вас, ни у администратора не подключён Telegram или WhatsApp (Профиль → Telegram / WhatsApp)',
      );
    }

    const accountLimit = ContactLookupService.accountPerDay();
    const usedBy = async (column: 'via_telegram' | 'via_whatsapp', id: number | null) =>
      id === null ? 0 : this.lookups.count({ where: { [column]: id, created_at: MoreThan(since) } });
    const [tgUsed, waUsed] = await Promise.all([usedBy('via_telegram', tgVia), usedBy('via_whatsapp', waVia)]);
    const tgAllowed = tgVia !== null && tgUsed < accountLimit;
    const waAllowed = waVia !== null && waUsed < accountLimit;
    if (!tgAllowed && !waAllowed) {
      throw new HttpException(
        { statusCode: 429, message: `Лимит проверок номеров через подключённые мессенджеры на сегодня исчерпан (${accountLimit} в сутки)` },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const [telegram, whatsapp] = await Promise.all([
      tgAllowed
        ? this.askTelegram(tgVia!, phone, contact.username)
        : Promise.resolve(this.skipped<TelegramFound>('Telegram', tgVia, tgDown, accountLimit)),
      waAllowed
        ? this.askWhatsApp(waVia!, phone)
        : Promise.resolve(this.skipped<WhatsAppFound>('WhatsApp', waVia, waDown, accountLimit)),
    ]);

    const notes = [telegram.note, whatsapp.note].filter(Boolean);
    const row = this.lookups.create({
      phone,
      contact_id: contact.id,
      requested_by: me.sub,
      forced: force,
      telegram: telegram.result,
      whatsapp: whatsapp.result,
      avatar: telegram.photo ?? whatsapp.photo ?? null,
      via_telegram: telegram.result ? telegram.via : null,
      via_whatsapp: whatsapp.result ? whatsapp.via : null,
      complete: telegram.settled && whatsapp.settled && Boolean(telegram.result || whatsapp.result),
      note: notes.length ? notes.join('; ') : null,
    });
    const saved = await this.lookups.save(row);
    this.logger.log(
      `contact ${contact.id} by user ${me.sub}: telegram ${telegram.result ? (telegram.result.found ? 'found' : 'none') : '-'} ` +
        `(via ${telegram.via ?? '-'}), whatsapp ${whatsapp.result ? (whatsapp.result.found ? 'found' : 'none') : '-'} (via ${whatsapp.via ?? '-'})`,
    );
    return saved;
  }

  /** The account that asks: the caller's own connected session, else the fallback user's (the admin). */
  private accountOf(sessions: ServiceSession[] | null, me: number): number | null {
    if (!sessions) return null;
    const connected = (id: number) => sessions.some((s) => Number(s.user_id) === id && s.status === 'connected');
    if (connected(me)) return me;
    const fallback = ContactLookupService.fallbackUser();
    return fallback > 0 && connected(fallback) ? fallback : null;
  }

  private skipped<T>(name: string, via: number | null, down: boolean, limit: number): ChannelOutcome<T> {
    if (via !== null) {
      return { result: null, via, photo: null, settled: false, note: `${name}: лимит проверок на сегодня исчерпан (${limit} в сутки)` };
    }
    if (down) return { result: null, via: null, photo: null, settled: false, note: `${name}-сервис не отвечает` };
    // nobody to ask: a stable state, the lookup need not be repeated because of it
    return { result: null, via: null, photo: null, settled: true, note: `${name} не подключён ни у вас, ни у администратора` };
  }

  private async askTelegram(via: number, phone: string, name: string | null): Promise<ChannelOutcome<TelegramFound>> {
    try {
      const { status, payload } = await callService(
        `${telegramServiceUrl()}/resolve-phone`,
        'POST',
        telegramServiceHeaders(),
        { user_id: via, phone, first_name: (name || '').slice(0, 64) || undefined, forget: true },
        25_000,
      );
      if (status !== 200 || !payload || typeof payload !== 'object') {
        return { result: null, via, photo: null, settled: false, note: `Telegram: ${this.message(payload, status)}` };
      }
      const tgId = Number(payload.tg_id);
      const found = Number.isFinite(tgId) && tgId > 0;
      const username = found && typeof payload.username === 'string' && /^[A-Za-z0-9_]{3,64}$/.test(payload.username) ? payload.username : null;
      if (payload.forgotten === false) this.logger.warn(`Telegram of user ${via}: the number imported for a lookup stayed in the contacts`);
      return {
        result: { found, tg_id: found ? tgId : null, username },
        via,
        photo: found ? this.fileName(payload.photo) : null,
        settled: true,
        note: null,
      };
    } catch (error) {
      if (!(error instanceof ServiceUnreachable)) throw error;
      return { result: null, via, photo: null, settled: false, note: 'Telegram-сервис не отвечает' };
    }
  }

  private async askWhatsApp(via: number, phone: string): Promise<ChannelOutcome<WhatsAppFound>> {
    try {
      const { status, payload } = await callService(`${whatsappServiceUrl()}/resolve`, 'POST', whatsappServiceHeaders(), { user_id: via, phone }, 30_000);
      if (status !== 200 || !payload || typeof payload !== 'object') {
        return { result: null, via, photo: null, settled: false, note: `WhatsApp: ${this.message(payload, status)}` };
      }
      const waId = typeof payload.wa_id === 'string' && payload.wa_id ? payload.wa_id.slice(0, 64) : null;
      return {
        result: { found: Boolean(waId), wa_id: waId },
        via,
        photo: waId ? this.fileName(payload.photo) : null,
        settled: true,
        note: null,
      };
    } catch (error) {
      if (!(error instanceof ServiceUnreachable)) throw error;
      return { result: null, via, photo: null, settled: false, note: 'WhatsApp-сервис не отвечает' };
    }
  }

  private message(payload: any, status: number): string {
    const text = payload && typeof payload === 'object' && typeof payload.message === 'string' ? payload.message.trim() : '';
    if (text) return text.slice(0, 200);
    if (status === 429) return 'слишком много проверок, повторите позже';
    if (status === 401) return 'сервис не принял ключ CRM';
    return `сервис ответил ошибкой ${status}`;
  }

  private fileName(value: unknown): string | null {
    return typeof value === 'string' && FILE_NAME.test(value) ? value : null;
  }

  // ------------------------------------------------------------------ the contact

  /** Fills the contact's empty places from the lookup; the names of what was written. */
  private async apply(contact: User, values: UserFiller[], row: ContactLookup): Promise<string[]> {
    AuditContext.setSource('web', 'messenger-lookup');
    const updated: string[] = [];
    const patch: Partial<User> = {};
    if (!contact.avatar && row.avatar) patch.avatar = row.avatar;
    const tgId = row.telegram?.found ? Number(row.telegram.tg_id) : 0;
    if (!contact.tg_id && tgId > 0) {
      const other = await this.users.findOne({ where: { tg_id: tgId, role: RoleEnum.CTR_AGENT, id: Not(contact.id) } });
      if (other) this.logger.warn(`contact ${contact.id}: Telegram ${tgId} is contact ${other.id} already (possible duplicate)`);
      else patch.tg_id = tgId;
    }
    const waId = row.whatsapp?.found ? row.whatsapp.wa_id : null;
    if (!contact.wa_id && waId) {
      const other = await this.users.findOne({ where: { wa_id: waId, role: RoleEnum.CTR_AGENT, id: Not(contact.id) } });
      if (other) this.logger.warn(`contact ${contact.id}: WhatsApp chat is contact ${other.id} already (possible duplicate)`);
      else patch.wa_id = waId;
    }
    if (Object.keys(patch).length) {
      await this.users.update(contact.id, patch);
      Object.assign(contact, patch);
      updated.push(...Object.keys(patch));
    }

    const username = row.telegram?.found ? row.telegram.username : null;
    if (username) {
      const field = await this.telegramField();
      if (field) {
        const value = `@${username}`;
        const existing = values.find((v) => v.filler?.id === field.id);
        if (!existing) {
          await this.userFillers.save(this.userFillers.create({ user: { id: contact.id } as User, filler: { id: field.id } as Filler, value }));
          updated.push('telegram_field');
        } else if (!String(existing.value ?? '').trim()) {
          await this.userFillers.update(existing.id, { value });
          existing.value = value;
          updated.push('telegram_field');
        }
      }
    }
    return updated;
  }

  /** The contacts' custom field «Telegram», if the CRM has one. */
  private async telegramField(): Promise<Filler | null> {
    const fields = await this.fillers.find({ where: { target: FillableTablesEnum.USER }, order: { id: 'ASC' } });
    return fields.find((f) => TELEGRAM_FIELDS.includes(String(f.field ?? '').trim().toLowerCase())) ?? null;
  }

  private answer(row: ContactLookup, cached: boolean, updated: string[]): MessengerLookupAnswer {
    const username = row.telegram?.found ? row.telegram.username : null;
    const waFound = Boolean(row.whatsapp?.found);
    return {
      phone: row.phone,
      avatar: row.avatar ?? null,
      telegram: {
        found: Boolean(row.telegram?.found),
        username,
        link: username ? `https://t.me/${username}` : null,
      },
      whatsapp: { found: waFound, link: waFound ? `https://wa.me/${phoneDigits(row.phone)}` : null },
      checked_at: new Date(row.created_at).toISOString(),
      via: {
        telegram: row.via_telegram ? `user ${row.via_telegram}` : null,
        whatsapp: row.via_whatsapp ? `user ${row.via_whatsapp}` : null,
      },
      note: row.note ?? null,
      cached,
      updated,
    };
  }
}
