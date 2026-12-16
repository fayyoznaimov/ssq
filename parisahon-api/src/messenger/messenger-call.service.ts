import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { User } from '../user/user.entity';
import { Deal } from '../deal/deal.entity';
import { Event, EventTypes } from '../events/event.entity';
import { EventBuilder } from '../events/event.builder';
import { CallBackService } from '../automation/call-back.service';
import { ACCOUNT_SQL, CHAT_SQL } from './message-key';

export type CallChannel = 'telegram' | 'whatsapp';

export interface MessengerCall {
  channel: CallChannel;
  /** the manager whose Telegram / WhatsApp it is */
  agent: User;
  /** the client (a known contact: a call never creates one) */
  contact: User;
  /** the manager called */
  outgoing: boolean;
  /** Telegram: the id of the chat's service message about the call; WhatsApp: the call id. One call = one entry. */
  key: number | string;
  /** Telegram: missed | busy | hangup | disconnect; WhatsApp: timeout */
  reason?: string | null;
  /** seconds talked (none: nobody picked up) */
  durationSec?: number | null;
  video?: boolean;
  /** when it rang */
  date?: Date | null;
}

export interface CallResult {
  status: 'saved' | 'duplicate';
  deal_ids: number[];
  event_ids: number[];
  missed: boolean;
  /** the «Авто: перезвонить» task made for this call (CallBackService), else null */
  task_id: number | null;
}

const CHANNELS: Record<CallChannel, { type: EventTypes; label: string }> = {
  telegram: { type: EventTypes.NEW_TELEGRAM_CALL, label: 'Telegram' },
  whatsapp: { type: EventTypes.NEW_WHATSAPP_CALL, label: 'WhatsApp' },
};

/**
 * A call in a manager's Telegram or WhatsApp chat with a client, as the services report it through the
 * receivers of messages (POST /telegram/incoming, /whatsapp/incoming with `call`):
 *  - only with a client the CRM knows (the receivers ignore unknown numbers: a phone has private calls);
 *  - one history entry per call (NEW_TELEGRAM_CALL / NEW_WHATSAPP_CALL; key: the account, the client, the
 *    message / call id), from the caller to the other side, dated by the call, duration in ms as a recording's;
 *  - in the client's one obvious open deal — the only open deal of the client this manager is responsible
 *    for — else on the client's card (no deal; the contact's and company's feeds show it). A call never opens
 *    a deal, as a recording does not (calls.service.ts);
 *  - a client's call nobody talked in (no duration: missed, declined) is a missed call (after_state.missed):
 *    CallBackService gives the manager «Авто: перезвонить»; a call of the manager, or one they talked in,
 *    answers the client and closes such a task.
 */
@Injectable()
export class MessengerCallService {
  private readonly logger = new Logger(MessengerCallService.name);

  constructor(
    @InjectRepository(Event) private events: Repository<Event>,
    private dataSource: DataSource,
    private callBack: CallBackService,
  ) {}

  static isMissed(outgoing: boolean, durationSec?: number | null): boolean {
    return !outgoing && !(Number(durationSec) > 0);
  }

  /** «Пропущенный звонок в Telegram», «Входящий видеозвонок в WhatsApp, 2:05», «Исходящий звонок в Telegram, без ответа». */
  static text(call: Pick<MessengerCall, 'channel' | 'outgoing' | 'reason' | 'durationSec' | 'video'>): string {
    const where = `в ${CHANNELS[call.channel].label}`;
    const kind = call.video ? 'видеозвонок' : 'звонок';
    const seconds = Math.round(Number(call.durationSec) || 0);
    if (MessengerCallService.isMissed(call.outgoing, call.durationSec)) {
      return `Пропущенный ${kind} ${where}${call.reason === 'busy' ? ' (отклонён)' : ''}`;
    }
    const talked = seconds > 0 ? `, ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : ', без ответа';
    return `${call.outgoing ? 'Исходящий' : 'Входящий'} ${kind} ${where}${talked}`;
  }

  async receive(call: MessengerCall): Promise<CallResult> {
    const { type, label } = CHANNELS[call.channel];
    const missed = MessengerCallService.isMissed(call.outgoing, call.durationSec);
    const already = await this.stored(call, type);
    if (already.length) {
      return {
        status: 'duplicate',
        deal_ids: [...new Set(already.map((e) => e.deal_id).filter((id): id is number => Boolean(id)))],
        event_ids: already.map((e) => e.id),
        missed,
        task_id: null,
      };
    }

    const dealId = await this.obviousDeal(call.agent.id, call.contact.id);
    const fromUser = call.outgoing ? call.agent : call.contact;
    const toUser = call.outgoing ? call.contact : call.agent;
    const seconds = Number(call.durationSec) > 0 ? Math.round(Number(call.durationSec)) : null;
    const at = call.date && !isNaN(call.date.getTime()) ? call.date : new Date();
    const event = EventBuilder.fromType(type)
      .originatedBy(fromUser)
      .addTargetUser(toUser)
      .addAfterState({
        message: MessengerCallService.text(call),
        outgoing: call.outgoing,
        missed,
        reason: call.reason ?? null,
        video: Boolean(call.video),
        duration_sec: seconds,
        from_user_id: fromUser.id,
        to_user_id: toUser.id,
      })
      .addCreatedAt(at);
    if (dealId) event.linkToDeal({ id: dealId } as Deal);
    event.outgoing = call.outgoing;
    event.duration = seconds ? seconds * 1000 : null;
    event.contact_id = call.contact.id;
    if (call.channel === 'telegram') event.tg_message_id = Number(call.key);
    else event.external_id = String(call.key);
    const saved = await this.events.save(event);

    let taskId: number | null = null;
    if (missed) {
      const rows: { company_id: number | null }[] = await this.dataSource.query(`SELECT company_id FROM "user" WHERE id = $1`, [call.contact.id]);
      const task = await this.callBack.onMissedCall({
        agentId: call.agent.id,
        contact: { id: call.contact.id, username: call.contact.username, phone: call.contact.phone, company_id: rows[0]?.company_id ?? null },
        dealId,
        channel: label,
        at,
      });
      taskId = task?.id ?? null;
    } else {
      // the manager called the client, or they talked: a «перезвонить» task of the client is done
      await this.answered(call.contact.id);
    }
    this.logger.log(
      `${label} call ${call.outgoing ? 'to' : 'from'} contact ${call.contact.id} of user ${call.agent.id}: ${missed ? 'missed' : `${seconds ?? 0}s`}` +
        `${dealId ? `, deal ${dealId}` : ', no deal'}${taskId ? `, task ${taskId}` : ''}`,
    );
    return { status: 'saved', deal_ids: dealId ? [dealId] : [], event_ids: [saved.id], missed, task_id: taskId };
  }

  /** The client got an answer (a message of the manager, a call): their «Авто: перезвонить» task closes. Never throws. */
  async answered(contactId: number): Promise<void> {
    try {
      await this.callBack.closeCalledBack(contactId);
    } catch (error) {
      this.logger.warn(`call-back tasks of contact ${contactId}: ${(error as Error).message}`);
    }
  }

  /** The entry of this call (account, client, key), in any deal or none. */
  private async stored(call: MessengerCall, type: EventTypes): Promise<{ id: number; deal_id: number | null }[]> {
    const key = call.channel === 'telegram' ? 'tg_message_id = $3::bigint' : 'external_id = $3';
    return this.events.query(
      `SELECT id, deal_id FROM event WHERE type = ${type} AND ${ACCOUNT_SQL} = $1 AND ${CHAT_SQL} = $2 AND ${key} ORDER BY id`,
      [call.agent.id, call.contact.id, String(call.key)],
    );
  }

  /** The only open deal of the client this manager is responsible for; none or several: null (the client's card). */
  private async obviousDeal(agentId: number, contactId: number): Promise<number | null> {
    const rows: { id: number }[] = await this.dataSource.query(
      `SELECT d.id FROM deal d JOIN deal_user du ON du."dealId" = d.id AND du."userId" = $1
        WHERE d.deleted_at IS NULL AND d.closed_at IS NULL AND d.agent_id = $2
        ORDER BY d.id LIMIT 2`,
      [contactId, agentId],
    );
    return rows.length === 1 ? Number(rows[0].id) : null;
  }
}
