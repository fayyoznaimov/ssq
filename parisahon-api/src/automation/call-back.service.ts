import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { EventTypes } from '../events/event.entity';
import { Task } from '../task/task.entity';
import { CHAT_TYPES, WorkSchedule } from '../analytics/control.service';
import { AuditJournal } from '../audit/audit-journal';
import { withChatLock } from '../messenger/message-key';
import { AUTO_CALL_BACK, AutoTaskService } from './auto-task.service';

/** Calls in the managers' messengers (MessengerCallService); a missed one has after_state.missed = true. */
export const MESSENGER_CALL_TYPES = [EventTypes.NEW_TELEGRAM_CALL, EventTypes.NEW_WHATSAPP_CALL];

/** A missed call older than this (caught up after a long break of the service) is history only, no task. */
const MAX_AGE_HOURS = 72;
/** How soon the manager is to call back, in working time. */
const DUE_MINUTES = 30;

/**
 * SQL: the event `o` answers a client who called — the manager wrote to them (an outgoing message, letter
 * or SMS), called them (an outgoing call in Telegram / WhatsApp, also one the client did not pick up: the
 * client sees it), or they talked (a call recording either way, a messenger call that lasted).
 * Binds: `chat` = CHAT_TYPES, `calls` = MESSENGER_CALL_TYPES.
 */
export function calledBackSql(o: string, chat: string, calls: string): string {
  return `((${o}.outgoing AND ${o}.type = ANY(${chat}))
           OR ${o}.type = ${EventTypes.NEW_CALL_RECORDING}
           OR (${o}.type = ANY(${calls}) AND (${o}.outgoing OR COALESCE(${o}.duration, 0) > 0)))`;
}

/**
 * The deadline of a call-back: DUE_MINUTES from now when the office works that long today, else that long
 * after the next opening (CONTROL_WORK_HOURS / CONTROL_WORK_DAYS, the schedule of «Контроль менеджеров»).
 */
export function callBackDue(schedule: WorkSchedule, now: Date, minutes = DUE_MINUTES): Date {
  for (let i = 0; i < 8; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const weekday = day.getDay() === 0 ? 7 : day.getDay();
    if (!schedule.days.has(weekday)) continue;
    const open = day.getTime() + schedule.startMin * 60000;
    const close = day.getTime() + schedule.endMin * 60000;
    const due = Math.max(open, now.getTime()) + minutes * 60000;
    if (due <= close) return new Date(due);
  }
  return new Date(now.getTime() + minutes * 60000);
}

export interface MissedCall {
  /** the manager whose Telegram / WhatsApp the call rang in: the task is theirs */
  agentId: number;
  contact: { id: number; username?: string | null; phone?: string | null; company_id?: number | null };
  /** the client's one obvious open deal (MessengerCallService), else null: the task is on the client's card */
  dealId: number | null;
  /** «Telegram» / «WhatsApp» */
  channel: string;
  /** when the client called */
  at: Date;
}

/**
 * «Авто: перезвонить»: a client called a manager's Telegram or WhatsApp and nobody answered.
 *  - the manager whose messenger it rang in gets the task «Авто: перезвонить: <клиент> (пропущенный звонок в
 *    Telegram, 10:05)», due DUE_MINUTES later in working hours (callBackDue), in the client's one obvious open
 *    deal, else on the client's card (the contact and their company);
 *  - one open task per client: more missed calls while one is open add none; none when somebody already
 *    answered the client after the call (a call caught up late) or the call is older than MAX_AGE_HOURS;
 *  - it closes itself (result «Клиенту перезвонили или написали») once the client was answered after their
 *    latest missed call (calledBackSql): at once when the answer comes through Telegram / WhatsApp
 *    (MessengerCallService.answered), and every AUTOPILOT_SEC by the autopilot for the rest (a recording of
 *    the phone, a letter, an SMS).
 * AUTO_MISSED_CALL_TASK=0 turns the tasks off (the calls stay in the history); AUTOPILOT=0 turns off every rule.
 */
@Injectable()
export class CallBackService {
  private readonly logger = new Logger(CallBackService.name);

  constructor(
    private dataSource: DataSource,
    private autoTasks: AutoTaskService,
  ) {}

  static enabled(): boolean {
    return process.env.AUTOPILOT !== '0' && process.env.AUTO_MISSED_CALL_TASK !== '0';
  }

  /** «Феруз», else the phone, else «клиент». */
  static nameOf(contact: MissedCall['contact']): string {
    return String(contact.username ?? '').trim() || String(contact.phone ?? '').trim() || 'клиент';
  }

  /** «10:05» today, «14.12 10:05» another day (the server's time zone). */
  static timeOf(at: Date, now = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
    const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
    return sameDay ? time : `${pad(at.getDate())}.${pad(at.getMonth() + 1)} ${time}`;
  }

  /** The task for a missed call, or null (switched off, one is open, already answered, too old). Never throws. */
  async onMissedCall(call: MissedCall): Promise<Task | null> {
    if (!CallBackService.enabled()) return null;
    if (Date.now() - call.at.getTime() > MAX_AGE_HOURS * 3600_000) return null;
    try {
      // the same client's calls into two messengers at once: one task
      return await withChatLock(`call-back:${call.contact.id}`, async () => {
        const open = await this.dataSource.query(
          `SELECT id FROM task WHERE closed_at IS NULL AND ctr_agent_id = $1 AND label LIKE $2 LIMIT 1`,
          [call.contact.id, `${AUTO_CALL_BACK}%`],
        );
        if (open.length) return null;
        if (await this.answeredSince(call.contact.id, call.dealId, call.at)) return null;
        const label = `${AUTO_CALL_BACK}: ${CallBackService.nameOf(call.contact)} (пропущенный звонок в ${call.channel}, ${CallBackService.timeOf(call.at)})`;
        const task = await this.autoTasks.createForUser(call.agentId, label, callBackDue(new WorkSchedule(), new Date()), call.dealId, {
          contactId: call.contact.id,
          companyId: call.contact.company_id ?? null,
        });
        if (task) this.logger.log(`missed call of contact ${call.contact.id} (${call.channel}): task ${task.id} for user ${call.agentId}`);
        return task;
      });
    } catch (error) {
      this.logger.warn(`missed call of contact ${call.contact.id}: no task: ${(error as Error).message}`);
      return null;
    }
  }

  /** Somebody answered the client (calledBackSql) after `since`: in a history entry of the client or of the deal. */
  private async answeredSince(contactId: number, dealId: number | null, since: Date): Promise<boolean> {
    const rows = await this.dataSource.query(
      `SELECT 1 FROM event o
        WHERE o.created_at > $3 AND (o.contact_id = $1 OR ($2::int IS NOT NULL AND o.deal_id = $2::int))
          AND ${calledBackSql('o', '$4', '$5')}
        LIMIT 1`,
      [contactId, dealId, since, CHAT_TYPES, MESSENGER_CALL_TYPES],
    );
    return rows.length > 0;
  }

  /**
   * Open «Авто: перезвонить» tasks (of one client, or all) whose client was answered after their latest missed
   * call: closed. Returns how many. The latest missed call, not the first: a client who called again after
   * the answer still waits.
   */
  async closeCalledBack(contactId: number | null = null): Promise<number> {
    const label = `${AUTO_CALL_BACK}%`;
    const result = await AuditJournal.around(
      this.dataSource,
      'task',
      't.closed_at IS NULL AND t.label LIKE $1 AND t.ctr_agent_id IS NOT NULL AND ($2::int IS NULL OR t.ctr_agent_id = $2::int)',
      [label, contactId],
      () =>
        this.dataSource.query(
          `UPDATE task t SET closed_at = now(), result = 'Клиенту перезвонили или написали'
            WHERE t.closed_at IS NULL AND t.label LIKE $1 AND t.ctr_agent_id IS NOT NULL AND ($2::int IS NULL OR t.ctr_agent_id = $2::int)
              AND EXISTS (SELECT 1 FROM event o
                           WHERE (o.contact_id = t.ctr_agent_id OR (t.deal_id IS NOT NULL AND o.deal_id = t.deal_id))
                             AND ${calledBackSql('o', '$3', '$4')}
                             AND o.created_at > COALESCE(
                                   (SELECT max(m.created_at) FROM event m
                                     WHERE m.contact_id = t.ctr_agent_id AND m.type = ANY($4) AND NOT m.outgoing
                                       AND m.after_state->>'missed' = 'true'),
                                   t.created_at))`,
          [label, contactId, CHAT_TYPES, MESSENGER_CALL_TYPES],
        ),
    );
    return Array.isArray(result) ? Number(result[1] ?? 0) : 0;
  }
}
