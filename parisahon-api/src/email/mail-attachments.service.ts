import { Injectable, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs/promises';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { FileService } from '../file/file.service';
import { RemoteFiles } from '../file/remote-files';
import { LoggerService } from '../helper/logger.service';
import { MailConnectionService, SHARED_ACCOUNT, archiveMailbox } from './mail-connection.service';

/** The letter on the mail server that holds a file left there (MAIL-F2). */
interface RemoteRow {
  file_id: number;
  path: string;
  mail_part: string;
  uid: number | null;
  uidvalidity: string | null;
  mailbox: string | null;
  account: number | null;
  message_id: string | null;
}

/** Deal files fetched from the mail server per sync run (they are kept on the CRM's disk). */
const DEAL_FILES_PER_RUN = 20;

/** The pictures of one letter shown by cid: at most this much together (a letter of photos shows the first ones). */
const INLINE_TOTAL_MAX = 12 * 1024 * 1024;
const INLINE_CACHE_MS = 10 * 60 * 1000;
const INLINE_CACHE_LETTERS = 30;

/**
 * MAIL-F2: the attachments of received letters stay on the mail server until they are needed. The sync
 * makes their rows (name, size: the letter and «Файлы» list them) with `mail_part`; the content is read
 * from the letter on the mail server when the file is first opened (RemoteFiles.ensure: nginx asks
 * GET /files/link-check before it serves /uploads/<name>) and kept on disk from then on. Files of a deal
 * are fetched after each sync run: the deal keeps them even when the letter goes from the mail server.
 */
@Injectable()
export class MailAttachmentsService implements OnModuleInit {
  /** file name -> the fetch under way: two requests for one file read the letter once */
  private readonly running = new Map<string, Promise<boolean>>();
  /** letter id -> its pictures by cid, for a while: the letter is opened again and again */
  private readonly inlineCache = new Map<number, { at: number; images: Record<string, string> }>();

  constructor(
    private dataSource: DataSource,
    private connection: MailConnectionService,
    private loggerService: LoggerService,
  ) {}

  onModuleInit(): void {
    RemoteFiles.register((name) => this.fetch(name));
  }

  /** Writes the file `name` from its letter on the mail server; false when it is not such a file or the letter is gone. */
  fetch(name: string): Promise<boolean> {
    const current = this.running.get(name);
    if (current) return current;
    const job = this.fetchOnce(name).finally(() => this.running.delete(name));
    this.running.set(name, job);
    return job;
  }

  /**
   * The pictures a letter's HTML shows by `cid:` (a logo, a photo pasted into the text): read from the letter
   * on the mail server and given as data: URLs, at most INLINE_TOTAL_MAX together. They are not files of the
   * CRM (MAIL-F1 does not keep the small ones), so the letter page asks for them when it shows the letter.
   */
  async inlineImages(email: {
    id: number;
    email_id: number | null;
    uidvalidity: string | null;
    from_mailbox: string | null;
    mail_account: number | null;
    message_id: string | null;
  }): Promise<Record<string, string>> {
    const cached = this.inlineCache.get(email.id);
    if (cached && Date.now() - cached.at < INLINE_CACHE_MS) return cached.images;
    const images: Record<string, string> = {};
    try {
      const source = await this.letterSource({
        file_id: 0,
        path: '',
        mail_part: '',
        uid: email.email_id,
        uidvalidity: email.uidvalidity,
        mailbox: email.from_mailbox,
        account: email.mail_account,
        message_id: email.message_id,
      });
      if (!source) return images;
      const parsed = await simpleParser(source);
      let total = 0;
      for (const attachment of parsed.attachments ?? []) {
        const cid = String(attachment.cid ?? attachment.contentId ?? '').replace(/^<|>$/g, '').trim();
        const type = String(attachment.contentType ?? '').toLowerCase();
        if (!cid || !type.startsWith('image/') || !attachment.content) continue;
        // an SVG can carry scripts: it is not shown as a picture of the letter
        if (type.includes('svg')) continue;
        total += attachment.content.length;
        if (total > INLINE_TOTAL_MAX) break;
        images[cid] = `data:${type};base64,${attachment.content.toString('base64')}`;
      }
    } catch (error) {
      this.loggerService.warn(`Mail letter ${email.id}: pictures not read from the mail server: ${(error as Error)?.message}`);
      return images;
    }
    this.inlineCache.set(email.id, { at: Date.now(), images });
    while (this.inlineCache.size > INLINE_CACHE_LETTERS) {
      this.inlineCache.delete(this.inlineCache.keys().next().value as number);
    }
    return images;
  }

  /** The files of deals still on the mail server are copied to disk (after each sync run). */
  async keepDealFiles(): Promise<number> {
    const rows: { path: string }[] = await this.dataSource.query(
      `SELECT f.path FROM file f
        WHERE f.mail_part IS NOT NULL AND EXISTS (SELECT 1 FROM deal_file df WHERE df."fileId" = f.id)
        ORDER BY f.id DESC LIMIT $1`,
      [DEAL_FILES_PER_RUN],
    );
    let fetched = 0;
    for (const row of rows) {
      if (await this.fetch(row.path)) fetched++;
    }
    return fetched;
  }

  private async fetchOnce(name: string): Promise<boolean> {
    const [row]: RemoteRow[] = await this.dataSource.query(
      `SELECT f.id AS file_id, f.path, f.mail_part, e.email_id AS uid, e.uidvalidity, e.from_mailbox AS mailbox,
              e.mail_account AS account, e.message_id
         FROM file f JOIN email e ON e.id = f.email_id
        WHERE f.path = $1 AND f.mail_part IS NOT NULL
        LIMIT 1`,
      [name],
    );
    if (!row) return false;
    try {
      const source = await this.letterSource(row);
      if (!source) {
        this.loggerService.warn(`Mail file ${row.file_id}: the letter is no longer on the mail server`);
        return false;
      }
      const parsed = await simpleParser(source);
      const [index, checksum] = String(row.mail_part).split(':');
      const attachments = parsed.attachments ?? [];
      const byIndex = attachments[Number(index)];
      const attachment = byIndex && byIndex.checksum === checksum ? byIndex : attachments.find((a) => a.checksum === checksum);
      if (!attachment?.content) {
        this.loggerService.warn(`Mail file ${row.file_id}: the attachment is not in its letter`);
        return false;
      }
      // written beside and renamed: nginx never serves half a file
      const target = join(FileService.UPLOADS_DIR, row.path);
      const partial = `${target}.mail-tmp`;
      await fs.writeFile(partial, attachment.content);
      await fs.rename(partial, target);
      await this.dataSource.query(`UPDATE file SET mail_part = NULL, size = $2 WHERE id = $1`, [row.file_id, attachment.content.length]);
      return true;
    } catch (error) {
      this.loggerService.warn(`Mail file ${row.file_id} not fetched from the mail server: ${(error as Error)?.message}`);
      return false;
    }
  }

  /**
   * The raw letter: by its uid in its folder (while the folder's UIDVALIDITY is the stored one), else by
   * its Message-ID in that folder and in the other folders the CRM reads (moved in webmail).
   */
  private async letterSource(row: RemoteRow): Promise<Buffer | null> {
    const account = Number(row.account ?? SHARED_ACCOUNT);
    const { inbox, sent, spam, trash } = this.connection.mailboxes;
    const folders = [...new Set([row.mailbox, inbox, sent, archiveMailbox(), trash, spam].filter((f): f is string => !!f))];
    for (const folder of folders) {
      const source = await this.connection
        .withMailbox(
          folder,
          async (imap: ImapFlow) => {
            const box = imap.mailbox;
            const validity = box && typeof box === 'object' ? String(box.uidValidity ?? '') : '';
            if (folder === row.mailbox && row.uid && row.uidvalidity && validity === String(row.uidvalidity)) {
              const message = await imap.fetchOne(String(row.uid), { source: true }, { uid: true });
              if (message && message.source) return message.source;
            }
            if (!row.message_id) return null;
            const uids = (await imap.search({ header: { 'message-id': row.message_id } }, { uid: true })) || [];
            if (!uids.length) return null;
            const message = await imap.fetchOne(String(uids[0]), { source: true }, { uid: true });
            return message && message.source ? message.source : null;
          },
          account,
        )
        .catch(() => null);
      if (source) return source;
    }
    return null;
  }
}
