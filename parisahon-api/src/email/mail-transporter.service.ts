import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Request } from 'express';
import * as nodemailer from 'nodemailer';
import * as process from 'process';
import { Repository } from 'typeorm';
import { HelperService } from '../helper/helper.service';
import { RoleEnum } from '../user/user.entity';
import { CreateTransporterDto } from './dto/create.transporter.dto';
import { EmailTransporter } from './email.transporter.entity';
import { MailConnectionService } from './mail-connection.service';
import { decryptMailPassword, encryptMailPassword } from './mail-secret';

/**
 * The employees' mailboxes ("transporters") of the company mail server: the CRM sends from them and,
 * since MAIL-R1, reads them (MailSyncService), so each employee's letters reach the CRM without a
 * shared mailbox. Each user sees only their own; the admin sees all
 * (GET /emails/transporters?all=true) and may delete any.
 *
 * A mailbox is saved only for the user's own address (the admin: any address) and only when the
 * mail server accepts the address and password: a mailbox also shows its letters to its owner, so
 * an agent could otherwise read a colleague's mail by adding their address with any password.
 */
/** The answer of the mail server to the address and password of a saved mailbox (GET .../check). */
export interface TransporterCheck {
  ok: boolean;
  message: string;
  checked_at: Date;
}

/** A page opened twice in a row does not log in twice: a burst of logins gets an IP blocked (cPHulk). */
const CHECK_CACHE_MS = 60_000;

@Injectable()
export class MailTransporterService {
  private checks = new Map<number, { at: number; result: TransporterCheck }>();

  constructor(
    @InjectRepository(EmailTransporter)
    private emailTransporterRepository: Repository<EmailTransporter>,
    private helperService: HelperService,
    private connection: MailConnectionService,
  ) {}

  /** The user's first mailbox the server accepted: the sender when there is no shared mailbox. */
  async firstVerified(userId: number): Promise<EmailTransporter | null> {
    return this.emailTransporterRepository
      .createQueryBuilder('t0')
      .where('t0.user_id = :userId', { userId })
      .andWhere('t0.verified_at IS NOT NULL')
      .orderBy('t0.id', 'ASC')
      .getOne();
  }

  async fetchTransporters(request: Request, all = false): Promise<EmailTransporter[]> {
    const qb = this.emailTransporterRepository.createQueryBuilder('t0');
    if (all && request['user']?.role === RoleEnum.ADMIN) {
      // the admin's overview: whose mailbox it is
      return qb
        .leftJoin('t0.created_by', 'owner')
        .addSelect(['owner.id', 'owner.username', 'owner.email'])
        .orderBy('t0.id', 'ASC')
        .getMany();
    }
    return qb
      .where('t0.created_by = :user_id', {
        user_id: this.helperService.extractUserIdFromRequest(request),
      })
      .getMany();
  }

  async fetchTransporterById(
    id: number,
    request: Request,
  ): Promise<EmailTransporter> {
    return this.fetchOwn(
      id,
      this.helperService.extractUserIdFromRequest(request),
    );
  }

  async createTransporter(
    data: CreateTransporterDto,
    request: Request,
  ): Promise<EmailTransporter> {
    const owner = await this.helperService.extractUserFromRequest(request);
    const email = data.email.trim();
    assertMayUse(email, owner.email, owner.role);
    await verifyMailbox(email, data.password);

    const newTransporter = new EmailTransporter();

    newTransporter.email = email;
    newTransporter.password = encryptMailPassword(data.password);
    newTransporter.created_by = owner;
    newTransporter.verified_at = new Date();

    const saved = await this.emailTransporterRepository.save(newTransporter);
    delete saved.created_by;
    return saved;
  }

  async updateTransporter(
    id: number,
    data: CreateTransporterDto,
    request: Request,
  ): Promise<void> {
    const transporter = await this.fetchTransporterById(id, request);
    const owner = await this.helperService.extractUserFromRequest(request);
    const email = data.email.trim();
    assertMayUse(email, owner.email, owner.role);

    const password = data.password || this.decryptPassword(transporter.password);
    if (email.toLowerCase() !== transporter.email.toLowerCase() || data.password || !transporter.verified_at) {
      await verifyMailbox(email, password);
      transporter.verified_at = new Date();
    }

    transporter.email = email;
    if (data.password) {
      transporter.password = encryptMailPassword(data.password);
    }

    await this.emailTransporterRepository.save(transporter);
    this.checks.delete(transporter.id);
    // the next sync logs in with the new address / password (and without the pause of a refused login)
    this.connection.forget(transporter.id);
  }

  /**
   * Logs in with the saved address and password, so the mailbox page shows whether the mailbox is
   * connected now (a password changed in cPanel or a block of the server is seen here, not only on
   * the next save). A success refreshes verified_at.
   */
  async checkTransporter(id: number, request: Request): Promise<TransporterCheck> {
    const transporter = await this.fetchTransporterById(id, request);
    const cached = this.checks.get(transporter.id);
    if (cached && Date.now() - cached.at < CHECK_CACHE_MS) return cached.result;

    const password = this.decryptPassword(transporter.password);
    const problem = await smtpLoginProblem(transporter.email, password);
    // reading (IMAP) too: the CRM loads the mailbox's letters with the same address and password
    const imapProblem = problem ? null : await this.connection.loginProblem(transporter.email.trim(), password);
    const checked_at = new Date();
    let result: TransporterCheck;
    if (imapProblem) {
      result = {
        ok: false,
        checked_at,
        message: `Письма отправляются, но почтовый сервер не даёт их читать (IMAP): «${imapProblem}». Проверьте ящик в cPanel хостинга.`,
      };
    } else if (problem) {
      result = {
        ok: false,
        checked_at,
        message:
          problem.auth
            ? `${problem.text}. Если пароль верный и вход в веб-почту работает, хостинг мог заблокировать вход ` +
              `с сервера CRM после неудачных попыток (cPHulk в cPanel). Если пароль меняли — введите новый и сохраните.`
            : `${problem.text}. Попробуйте проверить позже.`,
      };
    } else {
      await this.emailTransporterRepository.update(transporter.id, { verified_at: checked_at });
      result = {
        ok: true,
        checked_at,
        message: 'Почтовый сервер принял адрес и пароль: письма этого ящика загружаются в CRM и уходят с него.',
      };
      // a mailbox refused before reads again at once, not after the pause of the refused login
      this.connection.forget(transporter.id);
    }
    this.checks.set(transporter.id, { at: Date.now(), result });
    return result;
  }

  async deleteTransporter(id: number, request: Request): Promise<void> {
    const transporter =
      request['user']?.role === RoleEnum.ADMIN
        ? await this.helperService.getById(EmailTransporter, id)
        : await this.fetchTransporterById(id, request);

    await this.emailTransporterRepository.delete(transporter.id);
    this.checks.delete(transporter.id);
    // its letters stay in the CRM; the mailbox is no longer read
    this.connection.forget(transporter.id);
  }

  /** A sender account of the user `userId`; anyone else's is 403. */
  async fetchOwn(id: number, userId: number): Promise<EmailTransporter> {
    const transporter = await this.helperService.getById(EmailTransporter, id, [
      'created_by',
    ]);

    if (transporter.created_by?.id !== userId) {
      throw new ForbiddenException();
    }

    return transporter;
  }

  decryptPassword(encryptedPassword: string): string {
    return decryptMailPassword(encryptedPassword);
  }
}

/** Only the user's own address; the admin may connect any mailbox. */
function assertMayUse(email: string, ownEmail: string | null, role: RoleEnum): void {
  if (role === RoleEnum.ADMIN) return;
  if (!ownEmail || email.toLowerCase() !== ownEmail.trim().toLowerCase()) {
    throw new ForbiddenException(
      `Подключить можно только свой почтовый ящик (${ownEmail || 'адрес вашей учётной записи'}). Чужой ящик подключает администратор.`,
    );
  }
}

/**
 * Logs in to the SMTP of the company mail server (EMAIL_HOST, EMAIL_SMTP_PORT) with the address and
 * password; the mailbox is saved only when the server accepts them.
 */
async function verifyMailbox(email: string, password: string): Promise<void> {
  const problem = await smtpLoginProblem(email, password);
  if (!problem) return;
  throw new BadRequestException(
    problem.auth
      ? `${problem.text}: ящик не сохранён. Проверьте пароль.`
      : `${problem.text}: ящик не сохранён, попробуйте позже.`,
  );
}

/** null when the server accepted the login; else what went wrong, with the server's own answer. */
async function smtpLoginProblem(email: string, password: string): Promise<{ auth: boolean; text: string } | null> {
  const transport = nodemailer.createTransport({
    auth: { user: email, pass: password },
    host: process.env.EMAIL_HOST,
    port: Number(process.env.EMAIL_SMTP_PORT) || 465,
    secure: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
  try {
    await transport.verify();
    return null;
  } catch (error: any) {
    const code = String(error?.code ?? '');
    const status = Number(error?.responseCode) || 0;
    const answer = String(error?.response ?? '').trim();
    if (code === 'EAUTH' || [530, 534, 535].includes(status)) {
      return {
        auth: true,
        text: `Почтовый сервер не принял адрес или пароль ящика${answer ? ` (ответ сервера: «${answer}»)` : ''}`,
      };
    }
    return {
      auth: false,
      text: `Не удалось проверить ящик на почтовом сервере (${answer || error?.message || code || 'нет ответа'})`,
    };
  } finally {
    transport.close();
  }
}
