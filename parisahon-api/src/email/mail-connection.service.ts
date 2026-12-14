import {
  BadRequestException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ImapFlow, MailboxObject } from 'imapflow';
import * as process from 'process';
import { IsNull, Not, Repository } from 'typeorm';
import { LoggerService } from '../helper/logger.service';
import { EmailTransporter } from './email.transporter.entity';
import { decryptMailPassword } from './mail-secret';

/** `Email.mail_account` of the shared mailbox of the server settings (EMAIL_DEFAULT_USER). */
export const SHARED_ACCOUNT = 0;

/** The Archive folder of the mail server (cPanel: INBOX.Archive), EMAIL_ARCHIVE_MAILBOX. */
export function archiveMailbox(): string {
  return (process.env.EMAIL_ARCHIVE_MAILBOX ?? '').trim() || 'INBOX.Archive';
}

/** A mailbox the CRM reads: the shared one (id 0) or an employee's (the email_transporter id). */
export interface MailAccount {
  id: number;
  address: string;
}

/** One IMAP connection and what the server last said to its login. */
interface AccountConnection {
  imap: ImapFlow | null;
  connecting: Promise<void> | null;
  /**
   * The mail server refused the login: no new try before this moment. Every 3 minutes with a password
   * the server does not take kept the hosting's brute-force lock (cPHulk) on for days
   * («Temporary authentication failure»), so the account could not be unlocked by waiting.
   */
  loginRefused: { until: number; reason: string } | null;
}

/**
 * The IMAP connections of the CRM to the company mail server (EMAIL_HOST, EMAIL_IMAP_PORT): one per
 * mailbox it reads — the shared mailbox of the server settings (EMAIL_DEFAULT_USER, optional) and every
 * employee mailbox connected in «Почтовые ящики» whose password the server accepted (MAIL-R1: they used
 * to be used for sending only, so the letters of a mailbox reached the CRM only through the shared one).
 */
@Injectable()
export class MailConnectionService implements OnModuleInit, OnModuleDestroy {
  /**
   * Mail clients do not use the spam/trash flags consistently, so spam and
   * trash are known by the mailbox names only. The mailboxes of one cPanel server share the names.
   */
  readonly mailboxes = {
    inbox: process.env.EMAIL_MAIN_MAILBOX,
    sent: process.env.EMAIL_SENT_MAILBOX,
    spam: process.env.EMAIL_SPAM_MAILBOX,
    trash: process.env.EMAIL_TRASH_MAILBOX,
  };

  private connections = new Map<number, AccountConnection>();

  constructor(
    private loggerService: LoggerService,
    @InjectRepository(EmailTransporter)
    private transporterRepository: Repository<EmailTransporter>,
  ) {}

  onModuleInit(): void {
    if (!this.sharedAddress()) return;
    // Not awaited: a mail server that is down or does not answer (imapflow
    // waits up to 90 s for a connection) must not hold up the API start.
    this.ensure(SHARED_ACCOUNT).catch((error) =>
      this.loggerService.error(
        'IMAP is not available at startup, will retry on next use',
        error.stack,
      ),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.connections.values()].map((c) => c.imap?.logout().catch(() => undefined)));
  }

  /** The shared mailbox of the server settings; null when none is set (each employee's mailbox is read). */
  sharedAddress(): string | null {
    return (process.env.EMAIL_DEFAULT_USER ?? '').trim() || null;
  }

  /** The mailboxes the CRM reads: the shared one (when set) and every employee mailbox the server accepted. */
  async accounts(): Promise<MailAccount[]> {
    const shared = this.sharedAddress();
    const own = await this.transporterRepository.find({
      select: ['id', 'email'],
      where: { verified_at: Not(IsNull()) },
      order: { id: 'ASC' },
    });
    // a personal mailbox that is the shared one is read once, as the shared one
    const personal = own
      .filter((t) => !shared || t.email.trim().toLowerCase() !== shared.toLowerCase())
      .map((t) => ({ id: t.id, address: t.email.trim() }));
    return [...(shared ? [{ id: SHARED_ACCOUNT, address: shared }] : []), ...personal];
  }

  /** A live connection of the mailbox: every IMAP operation gets it through here. */
  async client(account: number = SHARED_ACCOUNT): Promise<ImapFlow> {
    await this.ensure(account);
    return this.connections.get(account).imap;
  }

  /** Runs `work` with `mailbox` selected and locked on the connection of `account`. */
  async withMailbox<T>(
    mailbox: string,
    work: (imap: ImapFlow) => Promise<T>,
    account: number = SHARED_ACCOUNT,
  ): Promise<T> {
    const imap = await this.client(account);
    const lock = await imap.getMailboxLock(mailbox);

    try {
      return await work(imap);
    } finally {
      lock.release();
    }
  }

  /** A mailbox disconnected or with a new password: its connection and its login pause go. */
  forget(account: number): void {
    const connection = this.connections.get(account);
    this.connections.delete(account);
    connection?.imap?.logout().catch(() => undefined);
  }

  /**
   * Logs in to IMAP once with an address and password (the check of a mailbox page): null when the
   * server let in, else its answer. The connection is closed again.
   */
  async loginProblem(user: string, pass: string): Promise<string | null> {
    const client = new ImapFlow({
      host: process.env.EMAIL_HOST,
      port: Number(process.env.EMAIL_IMAP_PORT) || 993,
      secure: true,
      auth: { user, pass },
      logger: false,
      connectionTimeout: 20_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    } as any);
    client.on('error', () => undefined);
    try {
      await client.connect();
      await client.logout().catch(() => undefined);
      return null;
    } catch (error) {
      const e = error as { responseText?: string; message?: string };
      client.close();
      return e?.responseText || e?.message || 'нет ответа';
    }
  }

  /**
   * The server closes an idle IMAP connection (imapflow's own socket timeout is
   * 5 minutes) and an ImapFlow instance cannot be reused after that, so a new
   * one is made when the current one does not answer.
   */
  private async ensure(account: number): Promise<void> {
    let connection = this.connections.get(account);
    if (!connection) {
      connection = { imap: null, connecting: null, loginRefused: null };
      this.connections.set(account, connection);
    }
    if (connection.loginRefused && Date.now() < connection.loginRefused.until) {
      throw new Error(connection.loginRefused.reason);
    }
    if (connection.imap?.usable) {
      try {
        await connection.imap.noop();
        return;
      } catch (error) {
        // Connection died without a close event yet, fall through to reconnect.
      }
    }

    if (!connection.connecting) {
      const current = connection;
      current.connecting = this.connect(account, current).finally(() => {
        current.connecting = null;
      });
    }

    await connection.connecting;
  }

  /** Address and password of the mailbox: the server settings for the shared one, else the saved mailbox. */
  private async credentials(account: number): Promise<{ user: string; pass: string }> {
    if (account === SHARED_ACCOUNT) {
      const user = this.sharedAddress();
      if (!user) throw new Error('Общий ящик CRM не задан (EMAIL_DEFAULT_USER)');
      return { user, pass: process.env.EMAIL_DEFAULT_PASSWORD ?? '' };
    }
    const transporter = await this.transporterRepository.findOne({ where: { id: account } });
    if (!transporter) throw new Error(`Почтовый ящик ${account} отключён`);
    return { user: transporter.email.trim(), pass: decryptMailPassword(transporter.password) };
  }

  private async connect(account: number, connection: AccountConnection): Promise<void> {
    const { user, pass } = await this.credentials(account);
    const log = (entry: any) =>
      this.loggerService.error(
        `IMAP ${user}: ${entry?.msg ?? ''} ${entry?.err?.responseText ?? entry?.err?.message ?? ''}`.trim(),
        entry?.err?.stack,
      );

    const client = new ImapFlow({
      host: process.env.EMAIL_HOST,
      port: Number(process.env.EMAIL_IMAP_PORT) || 993,
      secure: true,
      auth: { user, pass },
      // imapflow logs every protocol line by default; keep only problems.
      logger: { debug: () => {}, info: () => {}, warn: log, error: log },
    });

    // Without a listener an 'error' event would crash the process.
    client.on('error', (error) =>
      this.loggerService.error(`IMAP connection error (${user})`, error?.stack),
    );

    try {
      await client.connect();
    } catch (error) {
      const e = error as { authenticationFailed?: boolean; responseText?: string; message?: string };
      if (e?.authenticationFailed) {
        const minutes = Math.max(1, Number(process.env.EMAIL_LOGIN_RETRY_MINUTES) || 30);
        const answer = e.responseText || e.message || 'login refused';
        const reason =
          account === SHARED_ACCOUNT
            ? `Почтовый сервер не пускает общий ящик CRM ${user}: «${answer}». Проверьте этот ящик и его пароль в cPanel ` +
              `хостинга (и блокировку cPHulk); пароль общего ящика задаётся на сервере (EMAIL_DEFAULT_PASSWORD). ` +
              `Следующая попытка через ${minutes} мин.`
            : `Почтовый сервер не пускает ящик ${user}: «${answer}». Если пароль меняли — введите новый на странице ` +
              `ящика (Настройки → Почтовые ящики). Следующая попытка через ${minutes} мин.`;
        connection.loginRefused = { until: Date.now() + minutes * 60_000, reason };
        this.loggerService.error(`IMAP login refused for ${user}: ${answer}; next try in ${minutes} min`, '');
        throw new Error(reason);
      }
      throw error;
    }
    connection.loginRefused = null;
    connection.imap = client;
  }
}

/** The mailbox currently selected (locked) on the connection. */
export function selectedMailbox(imap: ImapFlow): MailboxObject {
  const mailbox = imap.mailbox;
  if (!mailbox || typeof mailbox === 'boolean') {
    throw new BadRequestException('IMAP: no mailbox is selected');
  }
  return mailbox;
}
