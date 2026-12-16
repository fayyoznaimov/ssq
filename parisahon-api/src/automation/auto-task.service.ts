import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { Task } from '../task/task.entity';
import { Deal } from '../deal/deal.entity';
import { EventTypes } from '../events/event.entity';
import { TaskEventDto } from '../events/dto/task.event.dto';
import { NotificationGateWay } from '../gateway/notification.gateway';
import { defaultTaskType } from '../task_type/default-task-type';
import { User } from '../user/user.entity';
import { Company } from '../company/company.entity';

/** Labels of the tasks the CRM creates by itself; the rules find their own tasks by these prefixes. */
export const AUTO_NEXT_STEP = 'Авто: запланируйте следующий шаг по сделке';
export const AUTO_REPLY = 'Авто: ответьте клиенту';
/** A client's call in the manager's Telegram / WhatsApp went unanswered (CallBackService): «Авто: перезвонить: <клиент> (…)». */
export const AUTO_CALL_BACK = 'Авто: перезвонить';

/** The client a task without a deal is about (the contact and their company): the client's card shows it. */
export interface AutoTaskClient {
  contactId?: number | null;
  companyId?: number | null;
}

/** A task for the responsible manager of a deal, created by a rule instead of a person. */
@Injectable()
export class AutoTaskService {
  private readonly logger = new Logger(AutoTaskService.name);

  constructor(
    @InjectRepository(Task) private tasks: Repository<Task>,
    @InjectRepository(Deal) private deals: Repository<Deal>,
    @InjectRepository(User) private users: Repository<User>,
    private eventEmitter: EventEmitter2,
    private gateway: NotificationGateWay,
  ) {}

  /** null when the deal has nobody responsible. Appears in the deal feed and live in the browser like any task. */
  async create(dealId: number, label: string, dueAt: Date): Promise<Task | null> {
    const deal = await this.deals.findOne({ where: { id: dealId }, relations: ['agent', 'company'] });
    if (!deal?.agent) return null;

    const task = new Task();
    task.label = label.slice(0, 255);
    task.agent = deal.agent;
    task.created_by = deal.agent;
    task.deal = deal;
    task.company = deal.company ?? null;
    task.allDay = false;
    task.type = await defaultTaskType(this.tasks.manager);
    // a due time already past (a promise of the client read late) gives an overdue task that starts then too:
    // a task never ends before it starts (CHK_task_times, migration 1795722000000-child-keys-checks)
    const now = new Date();
    task.start_time = dueAt.getTime() < now.getTime() ? dueAt : now;
    task.end_time = dueAt;
    const saved = await this.tasks.save(task);

    const eventData: TaskEventDto = { task: saved, deal, originated_by: deal.agent };
    this.eventEmitter.emit(EventTypes.NEW_TASK.toString(), eventData);
    try {
      this.gateway.sendNotification(JSON.stringify(saved));
    } catch (error) {
      this.logger.warn(`notification about task ${saved.id} failed: ${(error as Error).message}`);
    }
    return saved;
  }

  /**
   * A task for a staff member (not a deal's responsible): «Нет ответа на письмо» of Mail, «Авто: перезвонить»
   * of a missed call. With the deal of the matter when there is one (its feed shows the task); `client` names
   * the contact and the company it is about (with no deal: the client's card shows it). null when the user is gone.
   */
  async createForUser(userId: number, label: string, dueAt: Date, dealId: number | null = null, client: AutoTaskClient = {}): Promise<Task | null> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) return null;
    const deal = dealId ? await this.deals.findOne({ where: { id: dealId }, relations: ['company'] }) : null;

    const task = new Task();
    task.label = label.slice(0, 255);
    task.agent = user;
    task.created_by = user;
    task.deal = deal ?? null;
    task.company = deal?.company ?? (client.companyId ? ({ id: client.companyId } as Company) : null);
    if (client.contactId) task.ctr_agent = { id: client.contactId } as User;
    task.allDay = false;
    task.type = await defaultTaskType(this.tasks.manager);
    const now = new Date();
    task.start_time = dueAt.getTime() < now.getTime() ? dueAt : now;
    task.end_time = dueAt;
    const saved = await this.tasks.save(task);

    const eventData: TaskEventDto = { task: saved, deal: deal ?? null, originated_by: user };
    this.eventEmitter.emit(EventTypes.NEW_TASK.toString(), eventData);
    try {
      this.gateway.sendNotification(JSON.stringify(saved));
    } catch (error) {
      this.logger.warn(`notification about task ${saved.id} failed: ${(error as Error).message}`);
    }
    return saved;
  }
}
