import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { HelperService } from '../helper/helper.service';
import { LoggerService } from '../helper/logger.service';
import { User } from '../user/user.entity';
import { SendEmailDto } from './dto/send.email.dto';
import { EmailDraft } from './email-draft.entity';
import { EmailService } from './email.service';
import { MailDraftsService } from './mail-drafts.service';
import { toAuthUser } from './mailbox.service';

/** Letters sent per run: a long list waits for the next minute instead of holding one run for long. */
const PER_RUN = 10;

/**
 * «Отправить позже»: every MAIL_SCHEDULE_INTERVAL_SEC (60; 0 turns it off) the letters whose time has come
 * are sent as their author would send them now (the same checks of the deal, the letter answered or
 * forwarded). A sent letter leaves «Черновики»; one that failed stays there with the reason.
 * A letter that was being sent when the API stopped is not sent again by itself: the mail server may have
 * taken it already, so it is marked failed and the author decides.
 */
@Injectable()
export class MailOutboxService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private dataSource: DataSource,
    private drafts: MailDraftsService,
    private emailService: EmailService,
    private helperService: HelperService,
    private loggerService: LoggerService,
  ) {}

  onModuleInit(): void {
    const seconds = Number(process.env.MAIL_SCHEDULE_INTERVAL_SEC ?? 60);
    this.dataSource
      .query(
        `UPDATE email_draft SET status = 'failed',
                error = 'Отправка прервалась (сервер CRM перезапускался). Проверьте «Отправленные», прежде чем отправить ещё раз.'
          WHERE status = 'sending'`,
      )
      .catch(() => undefined);
    if (!(seconds > 0)) return;
    // «Отменить отправку»: a letter due before the next round is sent at its time (+ a moment)
    this.drafts.onScheduled((sendAt) => {
      const delay = sendAt.getTime() - Date.now();
      if (delay < seconds * 1000) setTimeout(() => this.runSoon(), Math.max(0, delay) + 300);
    });
    this.timer = setInterval(() => {
      this.runDue().catch((error) => this.loggerService.error(`mail outbox: ${(error as Error)?.message}`, (error as Error)?.stack));
    }, seconds * 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** runDue now, or as soon as the run going on ends. */
  private runSoon(tries = 30): void {
    if (this.running) {
      if (tries > 0) setTimeout(() => this.runSoon(tries - 1), 1000);
      return;
    }
    this.runDue().catch((error) => this.loggerService.error(`mail outbox: ${(error as Error)?.message}`, (error as Error)?.stack));
  }

  /** Sends the scheduled letters whose time has come; the number sent. */
  async runDue(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      // taken in one statement: a second run (or a second API) cannot take the same letter
      const [rows]: [EmailDraft[], number] = await this.dataSource.query(
        `UPDATE email_draft SET status = 'sending', error = NULL
          WHERE id IN (SELECT id FROM email_draft WHERE status = 'scheduled' AND send_at <= now()
                        ORDER BY send_at LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING *`,
        [PER_RUN],
      );
      for (const row of rows ?? []) {
        if (await this.sendOne(row)) sent++;
      }
    } finally {
      this.running = false;
    }
    return sent;
  }

  private async sendOne(draft: EmailDraft): Promise<boolean> {
    try {
      const user = await this.helperService.getById(User, Number(draft.user_id), ['group']);
      const data = Object.assign(new SendEmailDto(), {
        transporter_id: draft.transporter_id ?? undefined,
        deal_id: draft.deal_id ?? undefined,
        reply_to_email_id: draft.reply_to_email_id ?? undefined,
        forward_of_email_id: draft.forward_of_email_id ?? undefined,
        forward_file_ids: draft.forward_file_ids ?? undefined,
        with_signature: draft.with_signature ? 'true' : 'false',
        quote: draft.quote ? 'true' : 'false',
        remind_days: draft.remind_days ? String(draft.remind_days) : undefined,
        subject: draft.subject ?? '',
        body: draft.body ?? '',
        to: draft.to ?? [],
        cc: draft.cc ?? [],
        bcc: draft.bcc ?? [],
      });
      const files = await this.drafts.filesOf(draft);
      await this.emailService.sendFromForm(data, user, files, toAuthUser(user), { scheduled: true });
      await this.drafts.drop(draft.id);
      this.loggerService.log(`mail outbox: scheduled letter ${draft.id} "${draft.subject ?? ''}" sent for user ${draft.user_id}`);
      return true;
    } catch (error) {
      const reason = String((error as any)?.response?.message ?? (error as Error)?.message ?? error).slice(0, 500);
      this.loggerService.warn(`mail outbox: scheduled letter ${draft.id} not sent: ${reason}`);
      await this.dataSource
        .query(`UPDATE email_draft SET status = 'failed', error = $2 WHERE id = $1`, [draft.id, reason])
        .catch(() => undefined);
      return false;
    }
  }
}
