import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AutoTaskService } from '../automation/auto-task.service';
import { LoggerService } from '../helper/logger.service';

const PER_RUN = 50;

/**
 * «Напомнить, если не ответят» (MAIL-U1): when the time of a letter we sent has come and no letter of the
 * client answered it since (In-Reply-To / References, or the same conversation), the one who asked gets a task
 * «Нет ответа на письмо …» (in the letter's deal when it is in one). Every MAIL_REMIND_INTERVAL_SEC (600; 0: off).
 */
@Injectable()
export class MailRemindersService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private dataSource: DataSource,
    private autoTasks: AutoTaskService,
    private loggerService: LoggerService,
  ) {}

  onModuleInit(): void {
    const seconds = Number(process.env.MAIL_REMIND_INTERVAL_SEC ?? 600);
    if (!(seconds > 0)) return;
    this.timer = setInterval(() => {
      this.runDue().catch((error) => this.loggerService.error(`mail reminders: ${(error as Error)?.message}`, (error as Error)?.stack));
    }, seconds * 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The reminders due now: tasks for those not answered; the number of tasks. */
  async runDue(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let created = 0;
    try {
      // taken in one statement: a second API cannot take the same reminder
      const [rows]: [
        { id: number; subject: string | null; remind_by_id: number | null; message_id: string | null; sent_at: Date | null; tk: string; deleted: boolean }[],
        number,
      ] = await this.dataSource.query(
        `UPDATE email e SET remind_at = NULL
          WHERE e.id IN (SELECT id FROM email WHERE remind_at IS NOT NULL AND remind_at <= now()
                          ORDER BY remind_at LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING e.id, e.subject, e.remind_by_id, e.message_id, e.sent_at, (e.deleted_at IS NOT NULL) AS deleted,
                  COALESCE(NULLIF(split_part(COALESCE(e.reference_ids, ''), ' ', 1), ''), e.in_reply_to, e.message_id, 'id:' || e.id) AS tk`,
        [PER_RUN],
      );
      for (const row of rows ?? []) {
        if (row.deleted || !row.remind_by_id) continue;
        const [answer] = await this.dataSource.query(
          `SELECT 1 FROM email r
            WHERE r.outgoing = false AND r.is_spam = false AND r.deleted_at IS NULL
              AND r.sent_at > COALESCE($2::timestamptz, '-infinity')
              AND (($1::text IS NOT NULL AND (r.in_reply_to = $1 OR position($1 in COALESCE(r.reference_ids, '')) > 0))
                   OR COALESCE(NULLIF(split_part(COALESCE(r.reference_ids, ''), ' ', 1), ''), r.in_reply_to, r.message_id) = $3)
            LIMIT 1`,
          [row.message_id, row.sent_at, row.tk],
        );
        if (answer) continue;
        const [deal] = await this.dataSource.query(
          `SELECT dh.id FROM event eh JOIN deal dh ON dh.id = eh.deal_id AND dh.deleted_at IS NULL
            WHERE eh.type = 9 AND (eh.after_state -> 'data') ->> 'id' = $1::text
            ORDER BY eh.id DESC LIMIT 1`,
          [String(row.id)],
        );
        const [to] = await this.dataSource.query(`SELECT string_agg(value, ', ') AS list FROM email_to WHERE email_id = $1`, [row.id]);
        const subject = (row.subject ?? '').trim() || '(без темы)';
        const label = `Нет ответа на письмо «${subject}»${to?.list ? ` (${to.list})` : ''}`;
        const task = await this.autoTasks.createForUser(Number(row.remind_by_id), label, new Date(), deal?.id ? Number(deal.id) : null);
        if (task) {
          created++;
          this.loggerService.log(`mail reminders: task ${task.id} for user ${row.remind_by_id}, letter ${row.id} not answered`);
        }
      }
    } finally {
      this.running = false;
    }
    return created;
  }
}
