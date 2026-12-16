import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DefaultTaskRelations, Task } from './task.entity';
import { DataSource, Repository, SelectQueryBuilder } from 'typeorm';
import { HelperService } from '../helper/helper.service';
import {
  AssignToDto,
  CreateTaskDto,
  LinkToDto,
  TargetToEntityAttributeMapping,
  TargetToEntityMapping,
  UpdateTaskDto,
  ViableAssignTargets,
  ViableLinkTargets,
} from './dto/create.task.dto';
import { User, RoleEnum } from '../user/user.entity';
import { TaskType as TaskTypeEntity } from '../task_type/task_type.entity';
import { PaginationResponseDto } from '../helper/dto/pagination.dto';
import { CloseTaskDto } from './dto/close.task.dto';
import { Request } from 'express';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EventTypes } from '../events/event.entity';
import { TaskEventDto } from '../events/dto/task.event.dto';
import SearchTaskDto, { TaskType } from './dto/search.task.dto';
import { NotificationGateWay } from 'src/gateway/notification.gateway';
import { AuthUser } from '../auth/auth.guard';
import { Access } from '../auth/access';
import { contactSql, taskVisibilitySql } from './task-access';
import { taskShownSql } from './task-shown';
import { defaultTaskType } from '../task_type/default-task-type';

const PLAIN_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-11-23" without a time is a local date (the server's zone), not UTC midnight (05:00 here). */
export function isPlainDate(value: unknown): boolean {
  return typeof value === 'string' && PLAIN_DATE.test(value.trim());
}

export function toTaskDate(value: Date | string): Date {
  if (isPlainDate(value)) {
    const [y, m, d] = String(value).trim().split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(value);
}

/**
 * An all-day task lasts from 00:00 of its first day to 23:59 of its last day (local time), as the
 * bot makes them. An end at midnight is exclusive: an all-day event of the calendar on the 23rd
 * ends on the 24th at 00:00.
 */
export function allDaySpan(start: Date, end: Date): [Date, Date] {
  const from = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const atMidnight =
    end.getHours() === 0 && end.getMinutes() === 0 && end.getSeconds() === 0 && end.getMilliseconds() === 0;
  let last = atMidnight && end.getTime() > from.getTime() ? new Date(end.getTime() - 1) : end;
  if (last.getTime() < from.getTime()) last = from;
  return [from, new Date(last.getFullYear(), last.getMonth(), last.getDate(), 23, 59)];
}

/**
 * The plan rules of a task, the same for the web client and the bot (bot-crm.service.ts prepareTask):
 *  - TASK_IN_PAST: the deadline has passed already (a typo in the year, "в пятницу" read as last Friday):
 *    400 unless the request says it is deliberate (allow_past: the task is already done, or a backdated one);
 *  - TASK_DUPLICATE: the deal has another open task starting within ±15 minutes (a request repeated by
 *    voice or text): 409 with that task unless the request says to create it anyway (allow_duplicate).
 * The answer carries `code` (and `existing`) so the client can ask the user and send the flag back.
 */
export const TASK_IN_PAST = 'TASK_IN_PAST';
export const TASK_DUPLICATE = 'TASK_DUPLICATE';
export const DUPLICATE_WINDOW_MINUTES = 15;
// a form opened with "now" and saved a few minutes later is not a task in the past
const PAST_GRACE_MS = 5 * 60_000;

const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** "пт 20.11.2026 10:00" in the CRM's zone (TZ, Asia/Tashkent by default); without the time for an all-day task. */
export function taskStamp(value: Date | string, withTime = true): string {
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${WEEKDAYS[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
  return withTime ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
}

/**
 * The starts of tomorrow, the day after it, next week and the week after it (Monday): the columns of the
 * task board. `edges` — the client's four ISO moments (its zone); otherwise the server's zone.
 */
export function taskDayEdges(edges: string | undefined, now = new Date()): [Date, Date, Date, Date] {
  const parsed = String(edges ?? '')
    .split(',')
    .map((part) => new Date(part.trim()))
    .filter((d) => !Number.isNaN(d.getTime()));
  if (parsed.length === 4) return parsed as [Date, Date, Date, Date];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  const weekday = today.getDay() === 0 ? 7 : today.getDay();
  return [plus(1), plus(2), plus(8 - weekday), plus(15 - weekday)];
}

export interface TaskPlan {
  /** the task itself when it is changed (it is not its own duplicate) */
  id?: number | null;
  start: Date;
  end: Date;
  allDay: boolean;
  dealId?: number | null;
}

export interface TaskPlanIssues {
  past?: { code: string; message: string };
  duplicate?: {
    code: string;
    message: string;
    existing: { id: number; label: string; start: Date; end: Date; allDay: boolean; agent: string | null };
  };
}

/** Where a task is written from: "bot" — the CRM bot in Telegram (the history says «через бот»). */
export interface TaskWriteOptions {
  via?: 'bot' | 'web';
}

const LINK_NAMES: Record<ViableLinkTargets, string> = {
  [ViableLinkTargets.DEAL]: 'Сделка',
  [ViableLinkTargets.COMPANY]: 'Компания',
  [ViableLinkTargets.CTR_AGENT]: 'Контакт',
};

@Injectable()
export class TaskService {
  private readonly logger = new Logger(TaskService.name);

  constructor(
    @InjectRepository(Task)
    private taskRepository: Repository<Task>,
    private helperService: HelperService,
    private eventEmitter: EventEmitter2,
    private notificationGatewayService: NotificationGateWay,
    private dataSource: DataSource,
  ) { }

  /**
   * GET /tasks. `user`: the caller; everyone but admin and manager gets only the tasks they may see
   * (task-access.ts). `fields=short`: the task with the few fields of its deal, client, people and type
   * that the task pages show (the list, the board, the calendar) — a task with its full deal, company and
   * three user cards was ~1.4 KB, a board of 2 500 tasks 3.6 MB in 6 requests.
   */
  async fetchAll(query: SearchTaskDto, user?: AuthUser): Promise<PaginationResponseDto<any>> {
    const qb = this.withStatus(this.filteredTasks(query, user), query);
    let response: PaginationResponseDto<any>;
    if (query.fields === 'short') {
      // every join is many-to-one: LIMIT / OFFSET on the rows themselves (skip / take made TypeORM
      // pick the ids in a query of their own first)
      this.withShortRelations(qb);
      qb.offset(this.helperService.normalizeSkip(query.skip)).limit(this.helperService.normalizeLimit(query.limit));
      response = await this.helperService.withPagination(qb, query, 't0', null, true);
    } else {
      response = await this.helperService.withPagination(
        this.helperService.withRelations<any>(qb, DefaultTaskRelations, 't0', 3),
        query,
      );
    }

    response.data = response.data.map((task: Task) => {
      // the list names the times start / end
      const { start_time, end_time, ...rest } = task;
      return {
        ...rest,
        start: start_time,
        end: end_time,
      };
    });

    return response;
  }

  /**
   * The counters of the task pages (GET /tasks/counters): with the same filters as the list, but every
   * status at once — open, overdue, and the open ones by day as the board groups them: «сегодня», «завтра»,
   * «эта неделя», «следующая», «позже». `edges`: the starts of tomorrow, the day after, next week and the
   * week after it in the user's zone (ISO, comma-separated); without them the server's zone is used.
   */
  async counters(query: SearchTaskDto, user?: AuthUser): Promise<Record<string, number>> {
    const now = new Date();
    const [tomorrow, after, nextWeek, future] = taskDayEdges(query.edges, now);
    const day = `GREATEST(t0.start_time, :c_now)`;
    const open = `t0.closed_at IS NULL AND t0.end_time >= :c_now`;
    const row = await this.filteredTasks(query, user)
      .select(`COUNT(*) FILTER (WHERE t0.closed_at IS NULL)`, 'open')
      .addSelect(`COUNT(*) FILTER (WHERE t0.closed_at IS NULL AND t0.end_time < :c_now)`, 'overdue')
      .addSelect(`COUNT(*) FILTER (WHERE ${open} AND ${day} < :c_tomorrow)`, 'today')
      .addSelect(`COUNT(*) FILTER (WHERE ${open} AND ${day} >= :c_tomorrow AND ${day} < :c_after)`, 'tomorrow')
      .addSelect(`COUNT(*) FILTER (WHERE ${open} AND ${day} >= :c_after AND ${day} < :c_next)`, 'this_week')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${open} AND ${day} >= GREATEST(:c_after, :c_next) AND ${day} < :c_future)`,
        'next_week',
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${open} AND ${day} >= GREATEST(:c_after, :c_future))`, 'later')
      .addSelect(`COUNT(*) FILTER (WHERE t0.closed_at >= :c_today)`, 'closed_today')
      .setParameters({
        c_now: now,
        c_tomorrow: tomorrow,
        c_after: after,
        c_next: nextWeek,
        c_future: future,
        c_today: new Date(tomorrow.getTime() - 24 * 3600_000),
      })
      .getRawOne();
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(row ?? {})) out[key] = Number(value ?? 0);
    return out;
  }

  /** The WHERE of the list and of the counters: every filter but the status and the day of the board. */
  private filteredTasks(query: SearchTaskDto, user?: AuthUser): SelectQueryBuilder<Task> {
    const qb = this.taskRepository.createQueryBuilder('t0');

    if (query.type_id) {
      qb.andWhere('t0.type_id = :type_id', { type_id: query.type_id });
    }

    if (query.deal_id) {
      qb.andWhere('t0.deal_id = :deal_id', { deal_id: query.deal_id });
    }

    if (query.company_id) {
      qb.andWhere(
        `(t0.company_id = :company_id
          OR t0.deal_id IN (SELECT cd.id FROM deal cd WHERE cd.company_id = :company_id)
          OR t0.ctr_agent_id IN (SELECT cu.id FROM "user" cu WHERE cu.company_id = :company_id AND cu.role = :contact_role))`,
        { company_id: query.company_id, contact_role: RoleEnum.CTR_AGENT },
      );
    }

    if (query.ctr_agent_id) {
      qb.andWhere(
        `(t0.ctr_agent_id = :ctr_agent_id
          OR t0.deal_id IN (SELECT du."dealId" FROM deal_user du WHERE du."userId" = :ctr_agent_id))`,
        { ctr_agent_id: query.ctr_agent_id },
      );
    }

    // the stage of the task's deal (a sub-query: the joins of the response stay as they are)
    if (query.stage_ids) {
      qb.andWhere('t0.deal_id IN (SELECT sd.id FROM deal sd WHERE sd.stage_id IN (:...stage_ids))', {
        stage_ids: query.stage_ids,
      });
    }

    if (query.assigned_to && query.assigned_to.length > 0) {
      qb.andWhere('t0.agent_id IN (:...user_ids)', {
        user_ids: query.assigned_to,
      });
    }

    if (query.created_by && query.created_by.length > 0) {
      qb.andWhere('t0.created_by IN (:...creator_ids)', {
        creator_ids: query.created_by,
      });
    }

    // "Мои": assigned to me or to my group
    if (user && ['true', '1'].includes(String(query.mine ?? '').toLowerCase())) {
      qb.andWhere(
        user.group_id != null
          ? '(t0.agent_id = :mine_user OR t0.group_id = :mine_group)'
          : 't0.agent_id = :mine_user',
        { mine_user: user.sub, mine_group: user.group_id },
      );
    }

    // a plain end date means the whole day (the list sends dates, the calendar the end of its view)
    const tillDate = isPlainDate(query.till_date) ? `${query.till_date} 23:59:59.999` : query.till_date;
    if (query.from_date && query.till_date) {
      qb.andWhere('(t0.start_time, t0.end_time) OVERLAPS (:requested_start_time, :requested_end_time)', {
        requested_start_time: query.from_date,
        requested_end_time: tillDate,
      });
    } else {
      if (query.from_date) {
        qb.andWhere('t0.end_time >= :from_date', {
          from_date: query.from_date,
        });
      }

      if (query.till_date) {
        qb.andWhere('t0.start_time <= :till_date', {
          till_date: tillDate,
        });
      }
    }

    // when the tasks were set (the list's «Создана»)
    if (query.created_from) {
      qb.andWhere('t0.created_at >= :created_from', { created_from: query.created_from });
    }
    if (query.created_till) {
      qb.andWhere('t0.created_at <= :created_till', {
        created_till: isPlainDate(query.created_till) ? `${query.created_till} 23:59:59.999` : query.created_till,
      });
    }

    // when the tasks were done (the desktop counts the closed tasks of its period by this)
    if (query.closed_from) {
      qb.andWhere('t0.closed_at >= :closed_from', { closed_from: query.closed_from });
    }
    if (query.closed_till) {
      qb.andWhere('t0.closed_at <= :closed_till', {
        closed_till: isPlainDate(query.closed_till) ? `${query.closed_till} 23:59:59.999` : query.closed_till,
      });
    }

    // Tasks of a deal, company or contact in the trash stay in the database, but are not listed (task-shown.ts)
    qb.andWhere(taskShownSql('t0'));

    const visible = taskVisibilitySql(user, 't0');
    if (visible) {
      qb.andWhere(visible.sql, visible.params);
    }
    return qb;
  }

  /**
   * The status (query.type) and the day of the board: `day_from` / `day_till` — the open tasks not
   * overdue whose day is in [day_from, day_till); a task's day is its start, or today once it has started
   * (as the board and the counters group them).
   */
  private withStatus(qb: SelectQueryBuilder<Task>, query: SearchTaskDto): SelectQueryBuilder<Task> {
    const now = new Date();
    switch (query.type) {
      case TaskType.CLOSED:
        qb.andWhere('t0.closed_at IS NOT NULL');
        break;
      case TaskType.OVERDUE:
        qb.andWhere('t0.end_time < :current_time AND t0.closed_at IS NULL', { current_time: now });
        break;
      case TaskType.UPCOMING:
        qb.andWhere('t0.end_time >= :current_time AND t0.closed_at IS NULL', { current_time: now });
        break;
      case TaskType.ALL:
        break;
      default:
        // no status (the deal page, older clients) or "open"
        qb.andWhere('t0.closed_at IS NULL');
    }
    if (query.day_from || query.day_till) {
      qb.andWhere('t0.closed_at IS NULL AND t0.end_time >= :day_now', { day_now: now });
      if (query.day_from) {
        qb.andWhere('GREATEST(t0.start_time, :day_now) >= :day_from', { day_from: new Date(query.day_from) });
      }
      if (query.day_till) {
        qb.andWhere('GREATEST(t0.start_time, :day_now) < :day_till', { day_till: new Date(query.day_till) });
      }
    }
    return qb;
  }

  /** `fields=short`: what the task pages show of the deal, the client, the people and the type. */
  private withShortRelations(qb: SelectQueryBuilder<Task>): SelectQueryBuilder<Task> {
    return qb
      .leftJoin('t0.deal', 'sd')
      .addSelect(['sd.id', 'sd.label', 'sd.display_id', 'sd.closed_at'])
      .leftJoin('sd.company', 'sdc')
      .addSelect(['sdc.id', 'sdc.name'])
      .leftJoin('t0.company', 'sc')
      .addSelect(['sc.id', 'sc.name', 'sc.phone'])
      .leftJoin('t0.ctr_agent', 'sca')
      .addSelect(['sca.id', 'sca.username', 'sca.phone'])
      .leftJoin('sca.company', 'scac')
      .addSelect(['scac.id', 'scac.name'])
      .leftJoin('t0.agent', 'sa')
      .addSelect(['sa.id', 'sa.username'])
      .leftJoin('t0.group', 'sg')
      .addSelect(['sg.id', 'sg.name'])
      .leftJoin('t0.created_by', 'scb')
      .addSelect(['scb.id', 'scb.username'])
      .leftJoin('t0.type', 'st')
      .addSelect(['st.id', 'st.name']);
  }

  /**
   * The right to change one task (as RecordAccessGuard('task', 'update') checks it for PATCH /tasks/:id):
   * 404 when the user does not see it, 403 when they may not change it.
   */
  async assertMayChange(id: number, user: AuthUser): Promise<void> {
    await this.getVisibleById(id, user);
    const access = new Access(user);
    if (access.isManager) return;
    const row = (
      await this.dataSource.query(
        `SELECT t.agent_id, t.group_id, t."createdById" AS created_by, a.group_id AS agent_group, c.group_id AS creator_group
           FROM task t LEFT JOIN "user" a ON a.id = t.agent_id LEFT JOIN "user" c ON c.id = t."createdById"
          WHERE t.id = $1`,
        [id],
      )
    )[0];
    if (!row) throw new NotFoundException(`Task with id ${id} does not exist!`);
    if (!access.allowsTask('update', row.agent_id, row.group_id, row.created_by, [row.agent_group, row.creator_group])) {
      throw new ForbiddenException('No right to change this task');
    }
  }

  /**
   * The new times of a task moved to the day `day` (YYYY-MM-DD, the CRM's zone): the same time of day and
   * the same length; an all-day task stays all day. Moved to today at a time already gone (an overdue card
   * dropped on «Сегодня» of the board in the afternoon), it starts now instead — the next five minutes, at least
   * half an hour long — rather than being refused as a time in the past or landing among the overdue again.
   */
  movedTimes(task: Task, day: string, now = new Date()): { start_time: Date; end_time: Date; allDay: boolean } {
    const target = toTaskDate(day);
    const start = new Date(task.start_time);
    const end = new Date(task.end_time);
    if (task.allDay) {
      const [first, last0] = allDaySpan(start, end);
      // whole days after the first one (the last day ends at 23:59)
      const days = Math.max(0, Math.floor((last0.getTime() - first.getTime()) / 86400000));
      const last = new Date(target.getFullYear(), target.getMonth(), target.getDate() + days, 23, 59);
      return { start_time: target, end_time: last, allDay: true };
    }
    const length = Math.max(0, end.getTime() - start.getTime());
    const from = new Date(target.getFullYear(), target.getMonth(), target.getDate(), start.getHours(), start.getMinutes());
    if (target.toDateString() === now.toDateString() && from.getTime() + length <= now.getTime()) {
      const step = 5 * 60_000;
      const soon = new Date(Math.ceil(now.getTime() / step) * step);
      return { start_time: soon, end_time: new Date(soon.getTime() + Math.max(length, 30 * 60_000)), allDay: false };
    }
    return { start_time: from, end_time: new Date(from.getTime() + length), allDay: false };
  }

  async getById(id: number): Promise<Task> {
    return this.helperService.getById(Task, id, DefaultTaskRelations);
  }

  /** GET /tasks/:id: a task the user may not see is "not found", like a hidden deal. */
  async getVisibleById(id: number, user?: AuthUser): Promise<Task> {
    const task = await this.getById(id);
    const visible = taskVisibilitySql(user, 'vt');
    if (visible) {
      const row = await this.dataSource
        .createQueryBuilder()
        .select('1', 'ok')
        .from('task', 'vt')
        .where('vt.id = :task_id', { task_id: id })
        .andWhere(visible.sql, visible.params)
        .getRawOne();
      if (!row) throw new NotFoundException(`Task with id ${id} does not exist!`);
    }
    return task;
  }

  /**
   * `user`: the caller of POST /tasks; the deal, company or contact must be visible to them, and the
   * assignee within their task rights (assertCanAssign). `options.via` ("bot"): where the task was set,
   * kept in its history entry; the bot shows the plan warnings (past, duplicate) in its confirmation, so a
   * task confirmed there is deliberate.
   */
  async create(
    creator_id: number,
    data: CreateTaskDto,
    user?: AuthUser,
    options: TaskWriteOptions = {},
  ): Promise<Record<string, any>> {
    if (user) {
      await this.assertCanLink(user, data.link_to);
      await this.assertCanAssign(user, data.assign_to);
    }

    let newTask = new Task();
    const creator = await this.helperService.getById(User, creator_id);

    newTask = await this.assignValuesToEntity(newTask, data, creator);
    const confirmed = options.via === 'bot';
    await this.assertPlan(this.planOf(newTask), {
      allow_past: data.allow_past || confirmed,
      allow_duplicate: data.allow_duplicate || confirmed,
    });

    let savedTask = await this.taskRepository.save(newTask);
    savedTask = this.helperService.addUndefinedRelations(
      savedTask,
      DefaultTaskRelations,
    );
    if (options.via) (savedTask as any).via = options.via;

    const eventData: TaskEventDto = {
      task: savedTask,
      deal: savedTask.deal,
      originated_by: creator,
    };

    this.eventEmitter.emit(EventTypes.NEW_TASK.toString(), eventData);

    // The task is already saved: a failed notification must not fail the request
    try {
      await this.notifyAboutNewTask(savedTask);
    } catch (error) {
      this.logger.error(
        `Task ${savedTask.id} is created, but the notification failed: ${error?.message}`,
      );
    }

    return savedTask;
  }

  /**
   * Notifies about a new task linked to a company, a deal or a contact.
   *
   * The `notification` table requires a company, so the row is written when a
   * company can be found: the company itself, the company of the deal or the
   * company of the contact. The websocket notification is sent in any case.
   */
  private async notifyAboutNewTask(task: Task): Promise<void> {
    const companyId = await this.findCompanyIdOfTask(task);

    if (companyId) {
      await this.dataSource
        .createQueryBuilder()
        .insert()
        .into('notification')
        .values({ message: 'new task', company_id: companyId })
        .execute();
    }

    this.notificationGatewayService.sendNotification(JSON.stringify(task));
  }

  private async findCompanyIdOfTask(task: Task): Promise<number | null> {
    if (task.company) {
      return task.company.id;
    }

    let rows: { company_id: number | null }[] = [];

    if (task.deal) {
      rows = await this.dataSource.query(
        'SELECT company_id FROM deal WHERE id = $1',
        [task.deal.id],
      );
    } else if (task.ctr_agent) {
      rows = await this.dataSource.query(
        'SELECT company_id FROM "user" WHERE id = $1',
        [task.ctr_agent.id],
      );
    }

    return rows[0]?.company_id ?? null;
  }

  /**
   * PATCH /tasks/:id. Only what is sent changes. The links stay when the client sends what the
   * task is already linked to: an automatic task (deal + its company) moved on the board or in the
   * calendar used to lose its deal, because the client sends the company first.
   */
  async update(id: number, data: UpdateTaskDto, user?: AuthUser, options: TaskWriteOptions = {}): Promise<Task> {
    const task = await this.helperService.getById(Task, id, DefaultTaskRelations);
    const before = {
      start: new Date(task.start_time).getTime(),
      end: new Date(task.end_time).getTime(),
      deal: task.deal?.id ?? null,
      agent: task.agent?.id ?? null,
      group: task.group?.id ?? null,
    };

    this.setTimes(
      task,
      data.start_time ?? task.start_time,
      data.end_time ?? task.end_time,
      data.allDay ?? task.allDay,
    );

    if (data.assign_to) {
      const same =
        data.assign_to.target === ViableAssignTargets.AGENT
          ? before.agent === data.assign_to.id
          : before.group === data.assign_to.id;
      if (user && !same) await this.assertCanAssign(user, data.assign_to);
      task.resetAssignTarget();
      await this.assignTo(task, data.assign_to);
    }

    if (data.link_to && !(await this.isCurrentLink(task, data.link_to))) {
      if (user) await this.assertCanLink(user, data.link_to);
      task.resetLinkTarget();
      await this.linkTo(task, data.link_to);
    }

    if (data.label !== undefined) {
      task.label = data.label;
    }

    if (data.type_id) {
      task.type = await this.helperService.getById(TaskTypeEntity, data.type_id);
    } else if (!task.type) {
      task.type = await defaultTaskType(this.taskRepository.manager);
    }

    // the plan rules apply to a new time or a new deal (an old overdue task may still be renamed or handed over)
    const moved =
      before.start !== new Date(task.start_time).getTime() || before.end !== new Date(task.end_time).getTime();
    const relinked = before.deal !== (task.deal?.id ?? null);
    if (moved || relinked) {
      const confirmed = options.via === 'bot';
      await this.assertPlan(this.planOf(task), {
        allow_past: data.allow_past || !moved || confirmed,
        allow_duplicate: data.allow_duplicate || confirmed,
      });
    }

    const saved = await this.taskRepository.save(task);

    // moved or handed over: the bot reminds again before the new start (bot-reminder.service.ts)
    if (
      before.start !== new Date(saved.start_time).getTime() ||
      before.agent !== (saved.agent?.id ?? null) ||
      before.group !== (saved.group?.id ?? null)
    ) {
      await this.dataSource
        .query('DELETE FROM bot_reminder WHERE task_id = $1', [id])
        .catch((error) => this.logger.warn(`task ${id}: the bot reminder is not reset: ${error?.message}`));
    }

    return saved;
  }

  async delete(id: number): Promise<void> {
    return this.helperService.deleteById(Task, id);
  }

  private planOf(task: Task): TaskPlan {
    return {
      id: task.id ?? null,
      start: new Date(task.start_time),
      end: new Date(task.end_time),
      allDay: !!task.allDay,
      dealId: task.deal?.id ?? null,
    };
  }

  /**
   * What is wrong with the plan of a task (TASK_IN_PAST / TASK_DUPLICATE above), without refusing it:
   * the bot shows these as warnings in its confirmation; POST / PATCH /tasks refuse unless told otherwise.
   */
  async planIssues(plan: TaskPlan): Promise<TaskPlanIssues> {
    const issues: TaskPlanIssues = {};
    if (plan.end.getTime() < Date.now() - PAST_GRACE_MS) {
      issues.past = {
        code: TASK_IN_PAST,
        message: plan.allDay
          ? `Задача на прошедший день (${taskStamp(plan.start, false)}). Проверьте дату; если задача уже сделана или так и нужно — подтвердите.`
          : `Время задачи уже прошло (${taskStamp(plan.start)}). Проверьте дату; если задача уже сделана или так и нужно — подтвердите.`,
      };
    }
    // an all-day task has no time to collide with
    if (plan.dealId && !plan.allDay) {
      const window = DUPLICATE_WINDOW_MINUTES * 60_000;
      const rows: { id: number; label: string; start_time: Date; end_time: Date; allDay: boolean; agent: string | null }[] =
        await this.dataSource.query(
          `SELECT t.id, t.label, t.start_time, t.end_time, t."allDay", COALESCE(a.username, g.name) AS agent
           FROM task t LEFT JOIN "user" a ON a.id = t.agent_id LEFT JOIN "group" g ON g.id = t.group_id
           WHERE t.deal_id = $1 AND t.closed_at IS NULL AND NOT t."allDay" AND t.id <> $2
             AND t.start_time BETWEEN $3 AND $4
           ORDER BY t.start_time, t.id LIMIT 1`,
          [plan.dealId, plan.id ?? 0, new Date(plan.start.getTime() - window), new Date(plan.start.getTime() + window)],
        );
      const row = rows[0];
      if (row) {
        issues.duplicate = {
          code: TASK_DUPLICATE,
          message:
            `По этой сделке уже есть открытая задача на ${taskStamp(row.start_time)}: «${row.label}»` +
            `${row.agent ? ` (${row.agent})` : ''}.`,
          existing: {
            id: row.id,
            label: row.label,
            start: row.start_time,
            end: row.end_time,
            allDay: row.allDay,
            agent: row.agent,
          },
        };
      }
    }
    return issues;
  }

  /** POST / PATCH /tasks: 400 TASK_IN_PAST or 409 TASK_DUPLICATE (with the existing task) unless the flag says so. */
  async assertPlan(plan: TaskPlan, flags: { allow_past?: boolean; allow_duplicate?: boolean }): Promise<void> {
    const issues = await this.planIssues(plan);
    if (issues.past && !flags.allow_past) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', ...issues.past });
    }
    if (issues.duplicate && !flags.allow_duplicate) {
      throw new ConflictException({ statusCode: 409, error: 'Conflict', ...issues.duplicate });
    }
  }

  /** `options.via` ("bot"): where it was done, kept in the history entry of the closing. */
  async close(id: number, data: CloseTaskDto, request: Request, options: TaskWriteOptions = {}): Promise<void> {
    const task = await this.helperService.getById(
      Task,
      id,
      DefaultTaskRelations,
    );
    if (task.closed_at) {
      throw new BadRequestException('Задача уже выполнена');
    }

    task.result = data.result;
    task.closed_at = new Date();

    const savedTask = await this.taskRepository.save(task);
    if (options.via) (savedTask as any).via = options.via;

    const eventData: TaskEventDto = {
      task: savedTask,
      deal: savedTask.deal,
      originated_by: await this.helperService.extractUserFromRequest(request),
    };
    this.eventEmitter.emit(EventTypes.NEW_TASK_STATUS.toString(), eventData);
  }

  private async assignValuesToEntity(
    task: Task,
    data: CreateTaskDto,
    creator?: User,
  ): Promise<Task> {
    this.setTimes(task, data.start_time, data.end_time, data.allDay);

    // Assign newTask to a Group/User[role=agent]
    await this.assignTo(task, data.assign_to);

    // Link newTask to a Company/Deal/User[role=ctr_agent]
    await this.linkTo(task, data.link_to);

    if (creator) {
      task.created_by = creator;
    }

    task.label = data.label;
    // a task without a type breaks the task board and the deal history of older clients
    task.type = data.type_id
      ? await this.helperService.getById(TaskTypeEntity, data.type_id)
      : await defaultTaskType(this.taskRepository.manager);

    return task;
  }

  /**
   * Start, end and "all day". A date without a time ("2026-11-23", a click on a day in the calendar)
   * is that local day, and such a task is an all-day one (it used to become a task at 05:00).
   */
  private setTimes(task: Task, start: Date | string, end: Date | string, allDay: boolean): void {
    let from = toTaskDate(start);
    let till = toTaskDate(end ?? start);
    if (Number.isNaN(from.getTime()) || Number.isNaN(till.getTime())) {
      throw new BadRequestException('Неверная дата задачи');
    }
    const wholeDay = !!allDay || (isPlainDate(start) && isPlainDate(end ?? start));
    if (wholeDay) {
      [from, till] = allDaySpan(from, till);
    }
    if (till.getTime() < from.getTime()) {
      throw new BadRequestException('Срок задачи раньше её начала');
    }
    task.start_time = from;
    task.end_time = till;
    task.allDay = wholeDay;
  }

  private async assignTo(task: Task, assign: AssignToDto): Promise<void> {
    const assignTargetEntity = TargetToEntityMapping[assign.target];
    const assignee = await this.helperService.getById(assignTargetEntity, assign.id);
    if (assign.target === ViableAssignTargets.AGENT && (assignee as User).role === RoleEnum.CTR_AGENT) {
      throw new BadRequestException('Исполнителем задачи может быть только сотрудник, а не контакт клиента');
    }
    task[TargetToEntityAttributeMapping[assign.target]] = assignee;
  }

  private async linkTo(task: Task, link: LinkToDto): Promise<void> {
    // a personal task of the bot («напомни мне подготовить отчёт») is linked to nothing; POST /tasks still requires link_to
    if (!link) return;
    const linkTargetEntity = TargetToEntityMapping[link.target];
    task[TargetToEntityAttributeMapping[link.target]] =
      await this.helperService.getById(linkTargetEntity, link.id);
  }

  /** The client sends what the task is linked to already: the deal, the contact, the company or the company of its deal. */
  private async isCurrentLink(task: Task, link: LinkToDto): Promise<boolean> {
    switch (link.target) {
      case ViableLinkTargets.DEAL:
        return task.deal?.id === link.id;
      case ViableLinkTargets.CTR_AGENT:
        return task.ctr_agent?.id === link.id;
      case ViableLinkTargets.COMPANY: {
        if (task.company?.id === link.id) return true;
        if (!task.deal) return false;
        const rows = await this.dataSource.query('SELECT company_id FROM deal WHERE id = $1', [task.deal.id]);
        return rows[0]?.company_id != null && Number(rows[0].company_id) === link.id;
      }
    }
    return false;
  }

  /**
   * Whom the user may give a task to, by the task level of the user card ("Задачи: правка", the same
   * level that lets change the tasks of others): themselves and their own group always; a colleague of
   * their group with "group"; anyone with "all" (admin and manager: anyone). "Own" or none: a task for
   * a colleague would be a task the user may not change afterwards. 403 with the reason otherwise.
   */
  private async assertCanAssign(user: AuthUser, assign: AssignToDto | undefined): Promise<void> {
    if (!assign) return;
    const access = new Access(user);
    if (access.isManager) return;
    const mine = user.group_id ?? null;
    if (assign.target === ViableAssignTargets.AGENT && Number(assign.id) === user.sub) return;
    if (assign.target === ViableAssignTargets.GROUP && mine !== null && Number(assign.id) === Number(mine)) return;
    const scope = access.scope('task', 'update');
    if (scope === 'all') return;
    if (scope === 'group' && mine !== null) {
      if (assign.target === ViableAssignTargets.AGENT) {
        const row = (await this.dataSource.query('SELECT group_id FROM "user" WHERE id = $1', [assign.id]))[0];
        if (row && row.group_id !== null && Number(row.group_id) === Number(mine)) return;
      }
      throw new ForbiddenException('Задачу можно поставить себе, своей группе или коллеге из своей группы');
    }
    throw new ForbiddenException(
      mine !== null ? 'Задачу можно поставить только себе или своей группе' : 'Задачу можно поставить только себе',
    );
  }

  /**
   * A task may be put only on a deal, company or contact the user sees (and that is not in the trash):
   * 404 otherwise. A task goes into the history of its deal, so a deal also needs the right to change
   * it, as a comment does (POST /deals/:id/comments): 403 otherwise.
   */
  private async assertCanLink(user: AuthUser, link: LinkToDto): Promise<void> {
    if (!link) return;
    const access = new Access(user);
    let table: string;
    let filter: string;
    let cond: { sql: string; params: Record<string, any> };
    switch (link.target) {
      case ViableLinkTargets.DEAL:
        table = 'deal';
        filter = 'lt.deleted_at IS NULL';
        cond = access.dealSql('lt', 'view');
        break;
      case ViableLinkTargets.COMPANY:
        table = 'company';
        filter = 'lt.deleted_at IS NULL';
        cond = access.companySql('lt', 'view');
        break;
      default:
        table = 'user';
        filter = `lt.deleted_at IS NULL AND lt.role = '${RoleEnum.CTR_AGENT}'`;
        cond = contactSql(access, 'lt');
    }
    const row = await this.dataSource
      .createQueryBuilder()
      .select('1', 'ok')
      .from(table, 'lt')
      .where('lt.id = :link_id', { link_id: link.id })
      .andWhere(filter)
      .andWhere(cond.sql, cond.params)
      .getRawOne();
    if (!row) {
      throw new NotFoundException(`${LINK_NAMES[link.target] ?? 'Запись'} ${link.id} не найдена или нет доступа`);
    }
    if (link.target === ViableLinkTargets.DEAL && !access.isManager) {
      const deal = (
        await this.dataSource.query(
          'SELECT d.agent_id, a.group_id FROM deal d LEFT JOIN "user" a ON a.id = d.agent_id WHERE d.id = $1',
          [link.id],
        )
      )[0];
      if (!deal || !access.allowsDeal('update', deal.agent_id, deal.group_id)) {
        throw new ForbiddenException('Нет права менять эту сделку, поэтому задачу на неё поставить нельзя');
      }
    }
  }
}
