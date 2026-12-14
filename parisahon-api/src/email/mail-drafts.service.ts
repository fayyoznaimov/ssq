import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import { join, resolve } from 'path';
import { Repository } from 'typeorm';
import { User } from '../user/user.entity';
import { SaveDraftDto } from './dto/save.draft.dto';
import { SendEmailDto } from './dto/send.email.dto';
import { DraftFile, EmailDraft } from './email-draft.entity';
import { safeFileName } from './mail-text';

/** Where the files of drafts and of letters set to go later lie: not public/uploads (only the author may open them). */
export const DRAFTS_DIR = resolve(process.env.MAIL_DRAFTS_DIR || join(process.cwd(), 'storage', 'mail-drafts'));

/** A draft as the client sees it: its files without where they lie. */
export type DraftView = Omit<EmailDraft, 'user'>;

/** Files of one draft together at most this much (the mail server takes about 20 MB of attachments). */
const MAX_DRAFT_FILES_MB = Number(process.env.EMAIL_MAX_ATTACHMENTS_MB ?? 20) || 20;
const MAX_DRAFT_FILES = 20;

/**
 * Drafts («Черновики») and letters set to go later («Отправить позже»), each user's own. The forms save a
 * draft while the letter is written; sending it (POST /emails with draft_id) takes its files and removes it.
 * A scheduled letter is a draft with send_at: MailOutboxService sends it when the time comes.
 */
@Injectable()
export class MailDraftsService {
  constructor(
    @InjectRepository(EmailDraft)
    private drafts: Repository<EmailDraft>,
  ) {}

  /** The user's drafts and scheduled letters, the latest first. */
  async list(user: User): Promise<DraftView[]> {
    const rows = await this.drafts.find({ where: { user_id: user.id }, order: { updated_at: 'DESC' }, take: 200 });
    return rows.map(view);
  }

  async get(id: number, user: User): Promise<DraftView> {
    return view(await this.own(id, user));
  }

  /** A draft of the user (404 for anybody else's: they must not learn it is there). */
  async own(id: number, user: User): Promise<EmailDraft> {
    const draft = await this.drafts.findOne({ where: { id, user_id: user.id } });
    if (!draft) throw new NotFoundException('Черновик не найден: возможно, письмо уже отправлено');
    return draft;
  }

  /** Saves what is written (a new draft without `id`); new files are added to the ones saved before. */
  async save(user: User, data: SaveDraftDto, files: Array<Express.Multer.File> = []): Promise<DraftView> {
    const draft = data.id ? await this.own(+data.id, user) : Object.assign(new EmailDraft(), { user_id: user.id, files: [] });
    if (draft.status === 'sending') {
      throw new BadRequestException('Письмо уже отправляется: его нельзя изменить');
    }
    fill(draft, data);
    // a scheduled letter that is edited is a draft again until it is set to go once more
    if (draft.status !== 'draft') {
      draft.status = 'draft';
      draft.send_at = null;
      draft.error = null;
    }
    const saved = await this.drafts.save(draft);
    if (files.length) {
      saved.files = await this.addFiles(saved, files);
      await this.drafts.update(saved.id, { files: saved.files });
    }
    return view(saved);
  }

  /**
   * «Отправить позже»: the letter as the send form gave it (checked as for sending now), kept with its files
   * till `send_at`. The draft it was written in becomes that letter.
   */
  /** Who wants to know a letter was set to go (the outbox: a letter due in seconds is not left for its next round). */
  private scheduledListeners: ((sendAt: Date) => void)[] = [];

  onScheduled(listener: (sendAt: Date) => void): void {
    this.scheduledListeners.push(listener);
  }

  /**
   * «Отменить отправку»: a letter set to go (later, or within the seconds to undo) is a draft again. 400 when it
   * is being sent or gone already.
   */
  async cancel(id: number, user: User): Promise<DraftView> {
    const [rows]: [{ id: number }[], number] = await this.drafts.manager.query(
      `UPDATE email_draft SET status = 'draft', send_at = NULL, error = NULL, updated_at = now()
        WHERE id = $1 AND user_id = $2 AND status = 'scheduled'
      RETURNING id`,
      [id, user.id],
    );
    if (!rows?.length) {
      const left = await this.drafts.findOne({ where: { id, user_id: user.id } });
      if (left?.status === 'sending') throw new BadRequestException('Письмо уже отправляется: отменить нельзя');
      if (!left) throw new BadRequestException('Письмо уже отправлено');
    }
    return view(await this.own(id, user));
  }

  async schedule(user: User, data: SendEmailDto, files: Array<Express.Multer.File>, sendAt: Date, draft: EmailDraft | null): Promise<DraftView> {
    const row = draft ?? Object.assign(new EmailDraft(), { user_id: user.id, files: [] });
    fill(row, data as unknown as SaveDraftDto);
    row.bcc = data.bcc ?? [];
    row.send_at = sendAt;
    row.status = 'scheduled';
    row.error = null;
    const saved = await this.drafts.save(row);
    if (files.length) {
      saved.files = await this.addFiles(saved, files);
      await this.drafts.update(saved.id, { files: saved.files });
    }
    for (const listener of this.scheduledListeners) {
      try {
        listener(sendAt);
      } catch {
        /* the outbox's next round sends it */
      }
    }
    return view(saved);
  }

  /** The saved files of a draft as uploads, to be sent. */
  async filesOf(draft: EmailDraft): Promise<Express.Multer.File[]> {
    const out: Express.Multer.File[] = [];
    for (const file of draft.files ?? []) {
      let buffer: Buffer;
      try {
        buffer = await fs.readFile(this.pathOf(draft.id, file.id));
      } catch {
        throw new BadRequestException(`Файл «${file.name}» черновика не найден на сервере: приложите его заново`);
      }
      out.push({
        fieldname: 'files',
        originalname: file.name,
        encoding: '7bit',
        mimetype: file.type || 'application/octet-stream',
        size: buffer.length,
        buffer,
      } as Express.Multer.File);
    }
    return out;
  }

  async removeFile(id: number, fileId: string, user: User): Promise<DraftView> {
    const draft = await this.own(id, user);
    if (draft.status === 'sending') throw new BadRequestException('Письмо уже отправляется: его нельзя изменить');
    const files = draft.files ?? [];
    const file = files.find((f) => f.id === fileId);
    if (!file) throw new NotFoundException('Файл не найден в черновике');
    await fs.unlink(this.pathOf(draft.id, file.id)).catch(() => undefined);
    draft.files = files.filter((f) => f.id !== fileId);
    await this.drafts.update(draft.id, { files: draft.files });
    return view(draft);
  }

  /** Removes a draft and its files (the letter was sent, or the user deleted it). */
  async remove(id: number, user: User): Promise<void> {
    const draft = await this.own(id, user);
    await this.drop(draft.id);
  }

  /** The row and the files of a draft, whoever it belongs to (the outbox after sending). */
  async drop(id: number): Promise<void> {
    await this.drafts.delete(id);
    await fs.rm(join(DRAFTS_DIR, String(id)), { recursive: true, force: true }).catch(() => undefined);
  }

  private async addFiles(draft: EmailDraft, files: Array<Express.Multer.File>): Promise<DraftFile[]> {
    const kept = draft.files ?? [];
    const total = [...kept.map((f) => f.size), ...files.map((f) => f.size || f.buffer?.length || 0)].reduce((a, b) => a + b, 0);
    if (kept.length + files.length > MAX_DRAFT_FILES) {
      throw new BadRequestException(`К письму можно приложить не больше ${MAX_DRAFT_FILES} файлов`);
    }
    if (total > MAX_DRAFT_FILES_MB * 1024 * 1024) {
      throw new BadRequestException(
        `Вложения вместе ${(total / 1024 / 1024).toFixed(1)} МБ, почтовый сервер примет не больше ${MAX_DRAFT_FILES_MB} МБ`,
      );
    }
    await fs.mkdir(join(DRAFTS_DIR, String(draft.id)), { recursive: true });
    const added: DraftFile[] = [];
    for (const upload of files) {
      const file: DraftFile = {
        id: randomUUID(),
        name: safeFileName(upload.originalname),
        size: upload.size || upload.buffer?.length || 0,
        type: upload.mimetype || 'application/octet-stream',
      };
      await fs.writeFile(this.pathOf(draft.id, file.id), upload.buffer);
      added.push(file);
    }
    return [...kept, ...added];
  }

  private pathOf(draftId: number, fileId: string): string {
    // the id is ours (a UUID), never a name from the request
    if (!/^[0-9a-f-]{36}$/i.test(fileId)) throw new BadRequestException('Неверный файл черновика');
    return join(DRAFTS_DIR, String(draftId), fileId);
  }
}

/** What the form wrote, onto the draft row. */
function fill(draft: EmailDraft, data: SaveDraftDto): void {
  draft.transporter_id = data.transporter_id ? +data.transporter_id : null;
  draft.to = data.to ?? [];
  draft.cc = data.cc ?? [];
  draft.bcc = data.bcc ?? [];
  draft.subject = String(data.subject ?? '');
  draft.body = String(data.body ?? '');
  draft.deal_id = data.deal_id ? +data.deal_id : null;
  draft.reply_to_email_id = data.reply_to_email_id ? +data.reply_to_email_id : null;
  draft.forward_of_email_id = data.forward_of_email_id ? +data.forward_of_email_id : null;
  draft.forward_file_ids = Array.isArray(data.forward_file_ids) ? data.forward_file_ids.map(Number) : null;
  draft.with_signature = data.with_signature !== 'false';
  draft.quote = data.quote !== 'false';
  const days = Number(data.remind_days);
  draft.remind_days = Number.isInteger(days) && days >= 1 && days <= 30 ? days : null;
}

function view(draft: EmailDraft): DraftView {
  const { user: _user, ...rest } = draft as EmailDraft & { user?: User };
  return { ...rest, files: draft.files ?? [] };
}
