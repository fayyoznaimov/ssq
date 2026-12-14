import { BadRequestException, HttpException, Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as fs from 'fs/promises';
import { basename, join } from 'path';
import { FileService } from '../file/file.service';
import { RemoteFiles } from '../file/remote-files';
import { Request } from 'express';
import { Access } from '../auth/access';
import { AuthUser } from '../auth/auth.guard';
import { PaginationResponseDto } from '../helper/dto/pagination.dto';
import { HelperService } from '../helper/helper.service';
import { User } from '../user/user.entity';
import { CreateDealsFromLettersDto, LinkLetterDto } from './dto/create.deals.dto';
import { CreateSignDto } from './dto/create.sign.dto';
import { CreateTemplateDto } from './dto/create.template.dto';
import { CreateTransporterDto } from './dto/create.transporter.dto';
import { FetchEmailToDto } from './dto/fetch.email.to.dto';
import { SearchEmailDto } from './dto/search.email.dto';
import { SaveDraftDto } from './dto/save.draft.dto';
import { SendEmailDto } from './dto/send.email.dto';
import { Email } from './email.entity';
import { MailAttachmentsService } from './mail-attachments.service';
import { DraftView, MailDraftsService } from './mail-drafts.service';
import { MailFoldersService } from './mail-folders.service';
import { DealFromLetters, MailDealsService } from './mail-deals.service';
import { MailboxService, toAuthUser } from './mailbox.service';
import { MailSendingService, SendEmailOptions } from './mail-sending.service';
import { MailSignService } from './mail-sign.service';
import { MailSyncService, MailSyncStatus } from './mail-sync.service';
import { MailTemplateService } from './mail-template.service';
import { MailTransporterService } from './mail-transporter.service';

/**
 * The mail module as EmailController and other modules (triggers send through
 * sendEmail) see it. The work is done by:
 *  - MailConnectionService: the IMAP connection to the company mail server;
 *  - MailSyncService: copying its mailboxes into the database;
 *  - MailDealsService: which deals a letter belongs to, deals made from letters;
 *  - MailHistoryService: letters in the history of deals;
 *  - MailboxService: listing, opening, spam, deleting, who sees what;
 *  - MailSendingService: SMTP, the copy in Sent, deal history;
 *  - MailTransporterService, MailTemplateService, MailSignService: the user's
 *    sender accounts, templates and signature.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private sync: MailSyncService,
    private mailbox: MailboxService,
    private sending: MailSendingService,
    private mailDeals: MailDealsService,
    private transporters: MailTransporterService,
    private templates: MailTemplateService,
    private signs: MailSignService,
    private drafts: MailDraftsService,
    private folders: MailFoldersService,
    private attachments: MailAttachmentsService,
    private helperService: HelperService,
    private dataSource: DataSource,
  ) {}

  /**
   * Pulls new mail from the server, then answers like GET /emails, with `sync`: how the copying
   * went (a mailbox that failed, letters that could not be loaded, the last successful run).
   */
  async syncEmailsFromAllMailBoxes(
    query: SearchEmailDto,
    request: Request,
  ): Promise<PaginationResponseDto<Email[]> & { sync: MailSyncStatus }> {
    const user = await this.helperService.extractUserFromRequest(request);

    // the mail server may be away or not set up for this user: the letters already stored are shown anyway
    try {
      await this.sync.syncAllMailboxes();
    } catch (error) {
      this.logger.warn(`mail sync: ${(error as Error)?.message ?? error}`);
    }

    const page = await this.mailbox.fetchLocalEmails(query, user, request['user']);
    return Object.assign(page, { sync: this.sync.status() });
  }

  syncStatus(): MailSyncStatus {
    return this.sync.status();
  }

  // Mailbox

  fetchLocalEmails(query: SearchEmailDto, user: User = null, authUser: AuthUser = null) {
    return this.mailbox.fetchLocalEmails(query, user, authUser);
  }

  /** One letter as the letter page shows it, with the user's folders it is in. */
  async fetchOneLocalEmail(id: number, user: User, authUser: AuthUser = null) {
    const email = await this.mailbox.fetchOneLocalEmail(id, user, authUser);
    (email as any).folders = await this.folders.foldersOf(email.id, user);
    return email;
  }

  markRead(ids: number[], user: User) {
    return this.mailbox.markRead(ids, user);
  }

  markAsSpam(id: number, user: User) {
    return this.mailbox.markAsSpam(id, user);
  }

  markAsNotSpam(id: number, user: User) {
    return this.mailbox.markAsNotSpam(id, user);
  }

  deleteEmail(id: number, user: User) {
    return this.mailbox.deleteEmail(id, user);
  }

  restoreEmail(id: number, user: User) {
    return this.mailbox.restoreEmail(id, user);
  }

  async getEmailFolders() {
    try {
      return await this.mailbox.getEmailFolders();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Почтовый сервер недоступен или почта не настроена');
    }
  }

  fetchEmailTo(query: FetchEmailToDto, user: User = null) {
    return this.mailbox.fetchEmailTo(query, user);
  }

  /** «доб.сделку»: deals with the clients of the letters, the letters in their history. */
  async createDealsFromLetters(
    data: CreateDealsFromLettersDto,
    user: User,
    authUser: AuthUser,
  ): Promise<DealFromLetters[]> {
    const letters = await this.mailbox.accessibleLetters(data.email_ids, user);
    return this.mailDeals.createFromLetters(letters, data, user, authUser);
  }

  /**
   * «Привязать» a letter of no deal (Mail, «Неразобранные»): into a deal and / or to a contact; the
   * other stored letters of the address follow the contact.
   */
  async linkLetter(id: number, data: LinkLetterDto, user: User, authUser: AuthUser) {
    if (!data.deal_id && !data.contact_id) throw new BadRequestException('Выберите сделку или контакт');
    const [letter] = await this.mailbox.accessibleLetters([id], user);
    return this.mailDeals.linkLetter(letter, data, authUser ?? toAuthUser(user));
  }

  /** «доб.контакты»: the stored letters of the new contacts point to them (and go into their open deals). */
  linkLetterContacts(userIds: number[]) {
    return this.mailDeals.linkContacts(userIds);
  }

  // Sending

  /**
   * Sending for other modules (triggers): the sender's signature is added under the text.
   * The web form goes through sendFromForm.
   */
  sendEmail(
    data: SendEmailDto,
    originatedBy: User,
    files: Array<Express.Multer.File> = [],
    options: SendEmailOptions = { signature: true },
  ) {
    return this.sending.sendEmail(data, originatedBy, files, options);
  }

  /**
   * POST /emails. The signature only when the form asks for it (with_signature=true): the web
   * client of before put it into the text itself. The letter answered must be one the user may read.
   */
  async sendFromForm(
    data: SendEmailDto,
    originatedBy: User,
    files: Array<Express.Multer.File> = [],
    authUser: AuthUser | null = null,
    options: { scheduled?: boolean } = {},
  ): Promise<{ id: number; message_id: string } | { scheduled: true; draft: DraftView }> {
    // the draft the letter was written in (the user's own): its saved files go too, it goes when sent
    const draft = data.draft_id && !options.scheduled ? await this.drafts.own(+data.draft_id, originatedBy) : null;
    const repliedTo = data.reply_to_email_id
      ? await this.mailbox.accessibleLetter(+data.reply_to_email_id, originatedBy)
      : null;
    // the deal written from: one the user may change and not closed (an agent used to write into
    // the history of colleagues' and closed deals)
    const deal = data.deal_id
      ? await this.mailDeals.writableDeal(+data.deal_id, new Access(authUser ?? toAuthUser(originatedBy)))
      : null;
    // «Переслать»: a letter the user may read, its files (those chosen) go with it
    const forwarded = data.forward_of_email_id
      ? await this.mailbox.accessibleLetter(+data.forward_of_email_id, originatedBy, ['from_user', 'files'])
      : null;

    // «Отменить отправку»: the letter waits a few seconds as one set to go later; «Отменить» takes it back
    const undo = Number(data.undo_seconds ?? 0);
    if (undo > 0 && !data.send_at && !options.scheduled) {
      const sendAt = new Date(Date.now() + Math.min(Math.max(Math.round(undo), 3), 60) * 1000);
      return { scheduled: true, draft: await this.drafts.schedule(originatedBy, data, files, sendAt, draft) };
    }

    // «Отправить позже»: checked as above, kept till its time (a moment in the past or the next half
    // minute: sent now)
    if (data.send_at && !options.scheduled) {
      const sendAt = new Date(data.send_at);
      if (Number.isNaN(sendAt.getTime())) throw new BadRequestException('Неверное время отправки');
      if (sendAt.getTime() > Date.now() + 366 * 86400_000) {
        throw new BadRequestException('Отправку можно запланировать не дальше чем на год вперёд');
      }
      if (sendAt.getTime() > Date.now() + 30_000) {
        return { scheduled: true, draft: await this.drafts.schedule(originatedBy, data, files, sendAt, draft) };
      }
    }

    const all = [
      ...files,
      ...(draft ? await this.drafts.filesOf(draft) : []),
      ...(forwarded ? await forwardedFiles(forwarded, data.forward_file_ids) : []),
    ];
    const saved = await this.sending.sendEmail(data, originatedBy, all, {
      signature: data.with_signature === 'true',
      repliedTo,
      deal,
      forwarded,
    });
    if (draft) await this.drafts.drop(draft.id).catch(() => undefined);
    // «Напомнить, если не ответят»
    const days = Number(data.remind_days);
    if (Number.isInteger(days) && days >= 1 && days <= 30) {
      await this.dataSource
        .query(`UPDATE email SET remind_at = now() + make_interval(days => $2), remind_by_id = $3 WHERE id = $1`, [saved.id, days, originatedBy.id])
        .catch(() => undefined);
    }
    return { id: saved.id, message_id: saved.message_id };
  }

  // Drafts and letters set to go later («Черновики»)

  /** «Отменить отправку»: the letter set to go is a draft again. */
  cancelScheduled(id: number, user: User) {
    return this.drafts.cancel(id, user);
  }

  listDrafts(user: User) {
    return this.drafts.list(user);
  }

  getDraft(id: number, user: User) {
    return this.drafts.get(id, user);
  }

  saveDraft(user: User, data: SaveDraftDto, files: Array<Express.Multer.File> = []) {
    return this.drafts.save(user, data, files);
  }

  removeDraftFile(id: number, fileId: string, user: User) {
    return this.drafts.removeFile(id, fileId, user);
  }

  removeDraft(id: number, user: User) {
    return this.drafts.remove(id, user);
  }

  // Folders of the user's own («Мои папки»)

  listFolders(user: User) {
    return this.folders.list(user);
  }

  createFolder(user: User, name: string) {
    return this.folders.create(user, name);
  }

  renameFolder(id: number, user: User, name: string) {
    return this.folders.rename(id, user, name);
  }

  removeFolder(id: number, user: User) {
    return this.folders.remove(id, user);
  }

  addToFolder(id: number, user: User, ids: number[]) {
    return this.folders.addLetters(id, user, ids);
  }

  removeFromFolder(id: number, user: User, ids: number[]) {
    return this.folders.removeLetters(id, user, ids);
  }

  // The conversation, the pictures of a letter, the archive

  thread(id: number, user: User) {
    return this.mailbox.thread(id, user);
  }

  /** The pictures the letter's HTML shows by cid: (they stay on the mail server). */
  async inlineImages(id: number, user: User): Promise<Record<string, string>> {
    const letter = await this.mailbox.accessibleLetter(id, user, []);
    if (!letter.html || !/\bcid:/i.test(letter.html)) return {};
    return this.attachments.inlineImages(letter);
  }

  setArchived(id: number, user: User, archived: boolean) {
    return this.mailbox.setArchived(id, user, archived);
  }

  // Sender accounts

  fetchTransporters(request: Request, all = false) {
    return this.transporters.fetchTransporters(request, all);
  }

  fetchTransporterById(id: number, request: Request) {
    return this.transporters.fetchTransporterById(id, request);
  }

  createTransporter(data: CreateTransporterDto, request: Request) {
    return this.transporters.createTransporter(data, request);
  }

  updateTransporter(id: number, data: CreateTransporterDto, request: Request) {
    return this.transporters.updateTransporter(id, data, request);
  }

  checkTransporter(id: number, request: Request) {
    return this.transporters.checkTransporter(id, request);
  }

  deleteTransporter(id: number, request: Request) {
    return this.transporters.deleteTransporter(id, request);
  }

  // Templates

  fetchEmailTemplates(request: Request) {
    return this.templates.fetchEmailTemplates(request);
  }

  fetchEmailTemplateById(id: number, request: Request) {
    return this.templates.fetchEmailTemplateById(id, request);
  }

  createEmailTemplate(data: CreateTemplateDto, request: Request) {
    return this.templates.createEmailTemplate(data, request);
  }

  updateEmailTemplate(id: number, data: CreateTemplateDto, request: Request) {
    return this.templates.updateEmailTemplate(id, data, request);
  }

  deleteTemplate(id: number, request: Request) {
    return this.templates.deleteTemplate(id, request);
  }

  // Signatures

  fetchUsersWithSigns() {
    return this.signs.fetchUsersWithSigns();
  }

  fetchSignByUserId(user_id: number) {
    return this.signs.fetchSignByUserId(user_id);
  }

  upsertUserSign(data: CreateSignDto, request: Request) {
    return this.signs.upsertUserSign(data, request);
  }

  deleteUserSign(user_id: number, request: Request) {
    return this.signs.deleteUserSign(user_id, request);
  }
}

/**
 * The files of a forwarded letter as uploads (`ids`: those chosen; not given: all). A file still on the
 * mail server (MAIL-F2) is fetched first; one that cannot be read stops the sending with its name.
 */
async function forwardedFiles(letter: Email, ids?: number[]): Promise<Express.Multer.File[]> {
  const chosen = (letter.files ?? []).filter((file) => !ids || ids.includes(file.id));
  if (ids?.some((id) => !(letter.files ?? []).some((file) => file.id === id))) {
    throw new BadRequestException('Выбранного вложения нет в пересылаемом письме');
  }
  const out: Express.Multer.File[] = [];
  for (const file of chosen) {
    await RemoteFiles.ensure(file.path);
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(join(FileService.UPLOADS_DIR, basename(file.path)));
    } catch {
      throw new BadRequestException(
        `Вложение «${file.name}» пересылаемого письма недоступно (письма уже нет на почтовом сервере): уберите его из письма`,
      );
    }
    out.push({
      fieldname: 'files',
      originalname: file.name,
      encoding: '7bit',
      mimetype: 'application/octet-stream',
      size: buffer.length,
      buffer,
    } as Express.Multer.File);
  }
  return out;
}
