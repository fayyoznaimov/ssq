import { taskShownSql } from '../task/task-shown';
import { lastActivitySql, stuckAfterSql } from '../deal/deal-pulse';
import { CLOSING_STAGE_KINDS } from '../deal_stage/stage-kind';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Deal } from 'src/deal/deal.entity';
import { DealStage } from 'src/deal_stage/deal_stage.entity';
import { DealStageRecord } from 'src/deal_stage/deal_stage.records.entity';
import { StageKind } from 'src/deal_stage/stage-kind';
import { HelperService } from 'src/helper/helper.service';
import { Repository } from 'typeorm';
import { DealAnalyticsQuery } from './dto/deal.analytics.dto';
import { Recording } from './recordings.entity';
import { UserAnalyticsQuery } from './dto/user.analytics.dto';
import { RoleEnum, User } from 'src/user/user.entity';
import {
  ConsolidatedReportQuery,
  PeriodEnum,
} from './dto/consolidated.report.query.dto';
import { Company } from 'src/company/company.entity';
import { Task } from 'src/task/task.entity';
import { periodBounds } from './period';
import { ControlService } from './control.service';
import { PeriodQueryDto } from './dto/period.query.dto';

/** Staff roles: the people the reports are about (clients' contacts are not) */
const STAFF_ROLES = [RoleEnum.ADMIN, RoleEnum.MANAGER, RoleEnum.AGENT];

/** The call recorder stores `recording.duration` in milliseconds */
const MS_PER_MINUTE = 60000;

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectRepository(Deal)
    private dealRepository: Repository<Deal>,
    @InjectRepository(DealStage)
    private dealStageRepository: Repository<DealStage>,
    @InjectRepository(DealStageRecord)
    private dealStageRecordRepository: Repository<DealStageRecord>,
    @InjectRepository(Recording)
    private recordingRepository: Repository<Recording>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(Company)
    private companyRepository: Repository<Company>,
    @InjectRepository(Task)
    private taskRepository: Repository<Task>,
    private helperService: HelperService,
    private controlService: ControlService,
  ) {}

  /** A period of a report when both ends are given (plain end dates include the whole day), else null. */
  private static periodOf(query: { from_date?: string | Date; till_date?: string | Date }) {
    return query?.from_date && query?.till_date ? periodBounds({ from_date: query.from_date, till_date: query.till_date }) : null;
  }

  /**
   * «Анализ продаж»: the deals of the active pipeline by the stage they are in now — counted the way
   * «Сводный отчёт» counts them (one deal once, deleted deals never), so «N сделок» means the same on
   * both pages. With a period (from_date / till_date): the deals created in it. is_active: true — open
   * deals, false — closed ones, none — all.
   *  - deal_count / total_deal_budget of a stage: the deals in it now and their budget;
   *  - average_time_in_stage: minutes a deal spent in the stage before it moved on (the finished stays
   *    in the stage history of those same deals; null — no deal has left it yet), stage_time_count —
   *    how many stays that is;
   *  - total_deal_count / total_deal_budget: the deals counted above (the sum of the stages);
   *  - average_deal_duration_in_minutes: creation to closing of the closed deals among them (null when
   *    none is closed), closed_deal_count — how many.
   * Before, every pass of a deal through a stage was a "deal" (a deal that went through two stages
   * counted twice with its budget), the records of deleted deals were counted, and the total was every
   * deal of the database — shares of 700 %.
   */
  async dealAnalytics(query: DealAnalyticsQuery): Promise<Record<string, any>> {
    const period = AnalyticsService.periodOf(query);
    const params: any[] = [];
    let dealFilter = 'd.deleted_at IS NULL';
    if (query.is_active === 'true') dealFilter += ' AND d.closed_at IS NULL';
    else if (query.is_active === 'false') dealFilter += ' AND d.closed_at IS NOT NULL';
    if (period) {
      params.push(period.from_date, period.till_date);
      dealFilter += ' AND d.created_at >= $1 AND d.created_at <= $2';
    }

    const stageRows: any[] = await this.dealRepository.query(
      `SELECT s.id, s.name, s.color, s."order", s.description, s.kind,
              COALESCE(n.deal_count, 0) AS deal_count, COALESCE(n.budget, 0) AS total_deal_budget,
              t.average AS average_time_in_stage, COALESCE(t.count, 0) AS stage_time_count,
              COALESCE(rc.reached, 0) AS reached_count
         FROM deal_stage s
         JOIN collection c ON c.id = s.collection_id AND c.is_active = true
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS deal_count, SUM(d.budget) AS budget FROM deal d WHERE d.stage_id = s.id AND ${dealFilter}
         ) n ON TRUE
         LEFT JOIN LATERAL (
           SELECT AVG(r.moved_after_minutes) AS average, COUNT(r.moved_after_minutes) AS count
             FROM deal_stage_record r JOIN deal d ON d.id = r.deal_id
            WHERE r.stage_id = s.id AND r.moved_after_minutes IS NOT NULL AND ${dealFilter}
         ) t ON TRUE
         -- the deals that have been in the stage, now or before (the funnel: how far the deals get)
         LEFT JOIN LATERAL (
           SELECT COUNT(DISTINCT r.deal_id) AS reached
             FROM deal_stage_record r JOIN deal d ON d.id = r.deal_id
            WHERE r.stage_id = s.id AND ${dealFilter}
         ) rc ON TRUE
        ORDER BY s."order", s.id`,
      params,
    );

    const total: any = (
      await this.dealRepository.query(
        `SELECT COUNT(*) AS total_deal_count, COALESCE(SUM(d.budget), 0) AS total_deal_budget,
                COUNT(*) FILTER (WHERE d.closed_at IS NOT NULL) AS closed_deal_count,
                AVG(EXTRACT(EPOCH FROM (d.closed_at - d.created_at)) / 60) FILTER (WHERE d.closed_at IS NOT NULL)
                  AS average_deal_duration_in_minutes
           FROM deal d
           JOIN deal_stage s ON s.id = d.stage_id
           JOIN collection c ON c.id = s.collection_id AND c.is_active = true
          WHERE ${dealFilter}`,
        params,
      )
    )[0] ?? {};

    const number = (value: unknown) => (value === null || value === undefined ? null : Number(value));
    return {
      total_deal_count: Number(total.total_deal_count ?? 0),
      total_deal_budget: Number(total.total_deal_budget ?? 0),
      closed_deal_count: Number(total.closed_deal_count ?? 0),
      average_deal_duration_in_minutes: number(total.average_deal_duration_in_minutes),
      stages: stageRows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        color: row.color,
        order: Number(row.order),
        description: row.description,
        kind: row.kind,
        deal_count: Number(row.deal_count),
        total_deal_budget: Number(row.total_deal_budget),
        average_time_in_stage: number(row.average_time_in_stage),
        stage_time_count: Number(row.stage_time_count),
        reached_count: Number(row.reached_count),
      })),
    };
  }

  /**
   * The overview of «Аналитика» (GET /analytics/overview): the main numbers of the period next to the
   * same-length period before it, and what needs attention now — as the first screen of a CRM's
   * analytics. Every number is one cheap count; the answers come from «Контроль» (ControlService).
   */
  async overview(from: Date, till: Date): Promise<Record<string, any>> {
    const span = till.getTime() - from.getTime();
    const prevTill = new Date(from.getTime() - 1);
    const prevFrom = new Date(prevTill.getTime() - span);
    const sla = Number(process.env.CONTROL_SLA_MINUTES || 15);

    const numbers = async (a: Date, b: Date) => {
      const row: any = (
        await this.dealRepository.query(
          `SELECT
             (SELECT COUNT(*) FROM deal d WHERE d.deleted_at IS NULL AND d.created_at >= $1 AND d.created_at <= $2) AS new_deals,
             (SELECT COALESCE(SUM(d.budget), 0) FROM deal d WHERE d.deleted_at IS NULL AND d.created_at >= $1 AND d.created_at <= $2) AS new_budget,
             (SELECT COUNT(*) FROM deal d JOIN deal_stage s ON s.id = d.stage_id
               WHERE d.deleted_at IS NULL AND d.closed_at >= $1 AND d.closed_at <= $2 AND s.kind = $3) AS won,
             (SELECT COALESCE(SUM(d.budget), 0) FROM deal d JOIN deal_stage s ON s.id = d.stage_id
               WHERE d.deleted_at IS NULL AND d.closed_at >= $1 AND d.closed_at <= $2 AND s.kind = $3) AS won_budget,
             (SELECT COUNT(*) FROM deal d JOIN deal_stage s ON s.id = d.stage_id
               WHERE d.deleted_at IS NULL AND d.closed_at >= $1 AND d.closed_at <= $2 AND s.kind = $4) AS lost,
             (SELECT COUNT(*) FROM company c WHERE c.deleted_at IS NULL AND c.created_at >= $1 AND c.created_at <= $2) AS new_companies,
             (SELECT COUNT(*) FROM "user" u WHERE u.role = $5 AND u.deleted_at IS NULL AND u.created_at >= $1 AND u.created_at <= $2) AS new_contacts,
             (SELECT COUNT(*) FROM recording r WHERE r.created_at >= $1 AND r.created_at <= $2) AS calls,
             (SELECT COUNT(*) FROM task t WHERE t.closed_at >= $1 AND t.closed_at <= $2 AND ${taskShownSql('t')}) AS tasks_done`,
          [a, b, StageKind.WON, StageKind.LOST, RoleEnum.CTR_AGENT],
        )
      )[0];
      const control = await this.controlService.report({ from: a, till: b, slaMinutes: sla, waitingHours: 2 });
      const won = Number(row.won);
      const lost = Number(row.lost);
      return {
        new_deals: Number(row.new_deals),
        new_budget: Number(row.new_budget),
        won,
        won_budget: Number(row.won_budget),
        lost,
        // of the deals closed in the period, the share won
        win_rate: won + lost > 0 ? Math.round((won / (won + lost)) * 100) : null,
        average_won: won > 0 ? Math.round(Number(row.won_budget) / won) : null,
        new_clients: Number(row.new_companies) + Number(row.new_contacts),
        calls: Number(row.calls),
        tasks_done: Number(row.tasks_done),
        first_response_median_sec: control.summary.first_response_median_sec,
        in_sla_share: control.summary.in_sla_share,
        waiting_now: control.summary.waiting_now,
      };
    };

    const closing = CLOSING_STAGE_KINDS.map((k) => `'${k}'`).join(', ');
    const [current, previous, now] = await Promise.all([
      numbers(from, till),
      numbers(prevFrom, prevTill),
      this.dealRepository.query(
        `SELECT
           (SELECT COUNT(*) FROM task t WHERE t.closed_at IS NULL AND t.end_time < now() AND ${taskShownSql('t')}) AS overdue_tasks,
           (SELECT COUNT(*) FROM deal d LEFT JOIN deal_stage s ON s.id = d.stage_id
             WHERE d.deleted_at IS NULL AND d.closed_at IS NULL AND COALESCE(s.kind, '') NOT IN (${closing})
               AND NOT EXISTS (SELECT 1 FROM task t WHERE t.deal_id = d.id AND t.closed_at IS NULL)) AS deals_without_tasks,
           (SELECT COUNT(*) FROM deal d JOIN deal_stage s ON s.id = d.stage_id
             WHERE d.deleted_at IS NULL AND ${stuckAfterSql('d', 's')} > 0
               AND ${lastActivitySql('d')} < now() - make_interval(days => (${stuckAfterSql('d', 's')})::int)) AS stuck_deals`,
      ),
    ]);
    const attention = now[0] ?? {};
    return {
      period: { from, till },
      previous_period: { from: prevFrom, till: prevTill },
      current,
      previous: { ...previous, waiting_now: null },
      now: {
        overdue_tasks: Number(attention.overdue_tasks ?? 0),
        deals_without_tasks: Number(attention.deals_without_tasks ?? 0),
        stuck_deals: Number(attention.stuck_deals ?? 0),
        waiting_now: current.waiting_now,
      },
    };
  }

  /**
   * Calls per employee: the call recordings (`recording`, one row per call — the same calls
   * «Контроль» and «По менеджерам» count), of the period when from_date / till_date are given
   * (by the time of the call), else of all time. `recording.duration` is stored in milliseconds
   * by the recorder; the old keys hold minutes (one decimal, for older clients), the *_sec keys the
   * same durations in whole seconds — the page shows them as «2:05» / «1 ч 05 мин» («0.2» минуты
   * were 12 seconds).
   */
  async callAnalytics(query: PeriodQueryDto = {}): Promise<Record<string, any>> {
    const ms = MS_PER_MINUTE;
    const period = AnalyticsService.periodOf(query);
    const sql = `
    SELECT
      u.id AS user_id,
      u.username AS user_name,
      ROUND(AVG(r.duration) / ${ms}, 1) AS avg_duration,
      COUNT(*) AS call_count,
      SUM(CASE WHEN r.outgoing THEN 1 ELSE 0 END) AS outgoing_call_count,
      SUM(CASE WHEN NOT r.outgoing THEN 1 ELSE 0 END) AS incoming_call_count,
      ROUND(SUM(CASE WHEN r.outgoing THEN r.duration ELSE 0 END) / ${ms}.0, 1) AS total_outgoing_duration,
      ROUND(SUM(CASE WHEN NOT r.outgoing THEN r.duration ELSE 0 END) / ${ms}.0, 1) AS total_incoming_duration,
      ROUND(SUM(r.duration) / ${ms}.0, 1) AS total_call_duration,
      ROUND(AVG(r.duration) / 1000) AS avg_duration_sec,
      ROUND(SUM(CASE WHEN r.outgoing THEN r.duration ELSE 0 END) / 1000.0) AS total_outgoing_sec,
      ROUND(SUM(CASE WHEN NOT r.outgoing THEN r.duration ELSE 0 END) / 1000.0) AS total_incoming_sec,
      ROUND(SUM(r.duration) / 1000.0) AS total_call_sec
    FROM
        recording r
    JOIN
        public.user u ON r.user_id = u.id
    ${period ? 'WHERE r.created_at >= $1 AND r.created_at <= $2' : ''}
    GROUP BY
        u.id, u.username
    ORDER BY
        u.username;
  `;

    const rows = await this.recordingRepository.query(sql, period ? [period.from_date, period.till_date] : []);

    return rows.map((row) => ({
      user_id: +row.user_id,
      user_name: row.user_name,
      avg_duration: +row.avg_duration,
      call_count: +row.call_count,
      outgoing_call_count: +row.outgoing_call_count,
      incoming_call_count: +row.incoming_call_count,
      total_outgoing_duration: +row.total_outgoing_duration,
      total_incoming_duration: +row.total_incoming_duration,
      total_call_duration: +row.total_call_duration,
      duration_unit: 'minutes',
      avg_duration_sec: +row.avg_duration_sec,
      total_outgoing_sec: +row.total_outgoing_sec,
      total_incoming_sec: +row.total_incoming_sec,
      total_call_sec: +row.total_call_sec,
    }));
  }

  /**
   * «По менеджерам»: one row per staff member — admin, manager and agent (the salespeople are
   * agents) — for the period, counted the way every other report counts:
   *  - new deals: deals the employee is responsible for (agent_id), created in the period;
   *  - won: those in the successful stage (deal_stage.kind = won) closed in the period (by closed_at),
   *    as the consolidated report and the goals count them;
   *  - new clients: companies the employee created in the period (not marked old);
   *  - calls: the call recordings of the period, as «Звонки» and «Контроль» count them; minutes;
   *  - answers: «Контроль» (ControlService) — medians in working hours of the first answer to a new
   *    client and of any answer, the share answered within the norm.
   * An account that was deleted is listed only when it has numbers in the period.
   * Before (GET /users/manager-statistics, kept for older clients) it was role "manager" only, all
   * time, deals by creator, raw milliseconds counted once per linked deal, calendar seconds.
   */
  async managerAnalytics(from: Date, till: Date): Promise<Record<string, any>> {
    const rows: any[] = await this.userRepository.query(
      `SELECT u.id, u.username, u.email, u.phone, u.role, g.name AS group_name, (u.deleted_at IS NOT NULL) AS deleted,
              nd.count AS deal_count, nd.budget AS deal_budget, nd.average AS average_budget,
              wd.count AS won_count, wd.budget AS won_budget,
              (SELECT COUNT(*) FROM company c WHERE c.created_by = u.id AND c.deleted_at IS NULL AND c.is_old = false
                  AND c.created_at >= $1 AND c.created_at <= $2) AS new_client_count,
              rc.count AS call_count, rc.outgoing AS outgoing_call_count, rc.duration AS total_call_duration,
              tk.created AS task_created, tk.closed AS task_closed, tk.overdue AS task_overdue
         FROM "user" u
         LEFT JOIN "group" g ON g.id = u.group_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS count, COALESCE(SUM(d.budget), 0) AS budget, COALESCE(AVG(d.budget), 0) AS average
             FROM deal d WHERE d.agent_id = u.id AND d.deleted_at IS NULL AND d.created_at >= $1 AND d.created_at <= $2
         ) nd ON TRUE
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS count, COALESCE(SUM(d.budget), 0) AS budget
             FROM deal d JOIN deal_stage s ON s.id = d.stage_id
            WHERE d.agent_id = u.id AND d.deleted_at IS NULL AND d.closed_at IS NOT NULL
              AND d.closed_at >= $1 AND d.closed_at <= $2 AND s.kind = $3
         ) wd ON TRUE
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS count, COUNT(*) FILTER (WHERE r.outgoing) AS outgoing, COALESCE(SUM(r.duration), 0) AS duration
             FROM recording r WHERE r.user_id = u.id AND r.created_at >= $1 AND r.created_at <= $2
         ) rc ON TRUE
         -- tasks of the employee: set in the period, done in the period, overdue now (amoCRM's «по активностям»)
         LEFT JOIN LATERAL (
           SELECT COUNT(*) FILTER (WHERE t.created_at >= $1 AND t.created_at <= $2) AS created,
                  COUNT(*) FILTER (WHERE t.closed_at >= $1 AND t.closed_at <= $2) AS closed,
                  COUNT(*) FILTER (WHERE t.closed_at IS NULL AND t.end_time < now()) AS overdue
             FROM task t WHERE t.agent_id = u.id AND ${taskShownSql('t')}
         ) tk ON TRUE
        WHERE u.role IN ('admin', 'manager', 'agent')
        ORDER BY u.username`,
      [from, till, StageKind.WON],
    );
    const control = await this.controlService.report({
      from,
      till,
      slaMinutes: Number(process.env.CONTROL_SLA_MINUTES || 15),
      waitingHours: 2,
    });
    const answersOf = new Map<number, any>((control.agents ?? []).map((a: any) => [Number(a.id), a]));

    const data = rows
      .map((row) => {
        const answers = answersOf.get(Number(row.id));
        const calls = +row.call_count;
        return {
          id: +row.id,
          username: row.username,
          email: row.email,
          phone: row.phone,
          role: row.role,
          group_name: row.group_name ?? null,
          deleted: row.deleted === true,
          deal_count: +row.deal_count,
          deal_budget: +row.deal_budget,
          average_budget: Math.round(+row.average_budget),
          won_count: +row.won_count,
          won_budget: +row.won_budget,
          new_client_count: +row.new_client_count,
          call_count: calls,
          outgoing_call_count: +row.outgoing_call_count,
          incoming_call_count: calls - +row.outgoing_call_count,
          // milliseconds as stored; call_minutes is what the page shows
          total_call_duration: +row.total_call_duration,
          call_minutes: Math.round((+row.total_call_duration / MS_PER_MINUTE) * 10) / 10,
          turns: answers?.turns ?? 0,
          answered: answers?.answered ?? 0,
          late: answers?.late ?? 0,
          unanswered: answers?.unanswered ?? 0,
          first_response_median_sec: answers?.first_response_median_sec ?? null,
          response_median_sec: answers?.response_median_sec ?? null,
          in_sla_share: answers?.in_sla_share ?? null,
          task_created: +row.task_created,
          task_closed: +row.task_closed,
          task_overdue: +row.task_overdue,
        };
      })
      .filter(
        (row) =>
          !row.deleted || row.deal_count || row.won_count || row.new_client_count || row.call_count || row.turns ||
          row.task_created || row.task_closed,
      );

    return { period: { from, till }, norm: control.norm, data };
  }

  /**
   * "По сотрудникам": deals (responsible = the employee) and tasks (assignee =
   * the employee) created in the period, one row per staff member.
   *
   * Deals and tasks are aggregated in separate sub-queries. The old version
   * joined both onto the user, so every deal was counted once per task (and
   * vice versa), and an employee without a task in the period lost all of
   * their deals. Deleted deals are not counted.
   */
  async userAnalytics(query: UserAnalyticsQuery): Promise<Record<string, any>> {
    const period = periodBounds(query);

    const rows = await this.userRepository
      .createQueryBuilder('t0')
      .select('t0.id', 'id')
      .addSelect('t0.username', 'username')
      .addSelect('t0.role', 'role')
      .addSelect(
        `(SELECT COUNT(*) FROM deal d WHERE d.agent_id = t0.id AND d.deleted_at IS NULL
          AND d.created_at >= :from_date AND d.created_at <= :till_date)`,
        'deal_count',
      )
      .addSelect(
        `(SELECT COALESCE(SUM(d.budget), 0) FROM deal d WHERE d.agent_id = t0.id AND d.deleted_at IS NULL
          AND d.created_at >= :from_date AND d.created_at <= :till_date)`,
        'deal_budget',
      )
      .addSelect(
        `(SELECT COUNT(*) FROM task tk WHERE tk.agent_id = t0.id
          AND tk.created_at >= :from_date AND tk.created_at <= :till_date)`,
        'task_count',
      )
      .where('t0.role IN (:...roles)', { roles: STAFF_ROLES })
      .setParameters(period)
      .orderBy('t0.username', 'ASC')
      .getRawMany();

    return rows.map((row) => ({
      id: +row.id,
      username: row.username,
      role: row.role,
      deal_count: +row.deal_count,
      deal_budget: +row.deal_budget,
      task_count: +row.task_count,
    }));
  }

  /**
   * Сводный отчёт.
   *
   * Graph: "new" = deals created in the period (by creation date); "won" =
   * deals in the successful stage with `closed_at` in the period (by closing
   * date); "lost" = deals in the closed-not-realised stage, same rule. The old
   * version decided "new" and "won" by whether a deal had ever visited the
   * "НЕРАЗОБРАННОЕ" / "ПРЕДОПЛАТА" stages, which has nothing to do with winning.
   * Deleted deals are excluded everywhere (raw SQL filters `deleted_at`).
   */
  async consolidatedReportAnalytics(
    query: ConsolidatedReportQuery,
  ): Promise<Record<string, any>> {
    const period = periodBounds(query);
    // the meaning of a stage is its kind (deal_stage/stage-kind.ts), not its name
    const wonStageName = StageKind.WON;
    const lostStageName = StageKind.LOST;

    // Bucket boundaries of the graph
    let unit = 'week';
    let bucketEnd = '6 days';
    if (query.period === PeriodEnum.MONTHLY) {
      unit = 'month';
      bucketEnd = '1 month - 1 day';
    } else if (query.period === PeriodEnum.YEARLY) {
      unit = 'year';
      bucketEnd = '1 year - 1 day';
    }
    // Plain `YYYY-MM-DD` strings: a period is a calendar date, not a moment, so
    // it must not go through a time zone on the way to JSON (a timestamp at
    // midnight would show up as the previous day in a browser west of the API).
    const bucketSelect = (column: string) =>
      `TO_CHAR(DATE_TRUNC('${unit}', ${column}), 'YYYY-MM-DD') AS date_start, ` +
      `TO_CHAR(DATE_TRUNC('${unit}', ${column}) + INTERVAL '${bucketEnd}', 'YYYY-MM-DD') AS date_end`;
    const bucketGroup = (column: string) =>
      `GROUP BY DATE_TRUNC('${unit}', ${column}) ORDER BY DATE_TRUNC('${unit}', ${column})`;

    const newGraphStats: Record<string, any>[] = await this.dealRepository.query(
      `SELECT COUNT(t0.id) AS count, ${bucketSelect('t0.created_at')}
         FROM deal t0
        WHERE t0.deleted_at IS NULL
          AND t0.created_at >= $1 AND t0.created_at <= $2
        ${bucketGroup('t0.created_at')}`,
      [period.from_date, period.till_date],
    );

    const closedGraphSql = `
      SELECT COUNT(t0.id) AS count, ${bucketSelect('t0.closed_at')}
        FROM deal t0
       WHERE t0.deleted_at IS NULL
         AND t0.closed_at IS NOT NULL
         AND t0.closed_at >= $1 AND t0.closed_at <= $2
         AND t0.stage_id IN (SELECT s.id FROM deal_stage s WHERE s.kind = $3)
       ${bucketGroup('t0.closed_at')}`;

    const wonGraphStats: Record<string, any>[] = await this.dealRepository.query(
      closedGraphSql,
      [period.from_date, period.till_date, wonStageName],
    );
    const lostGraphStats: Record<string, any>[] =
      await this.dealRepository.query(closedGraphSql, [
        period.from_date,
        period.till_date,
        lostStageName,
      ]);

    // Merge the three series by bucket (the old code keyed the Map by the Date
    // objects `pg` returns, and two equal Dates are different keys, so new and
    // won of the same bucket never met).
    const graphDataMap = new Map<string, Record<string, any>>();
    const bucketOf = (row: Record<string, any>) => {
      const key = String(row.date_start);
      if (!graphDataMap.has(key)) {
        graphDataMap.set(key, {
          date_start: row.date_start,
          date_end: row.date_end,
          new_count: 0,
          won_count: 0,
          lost_count: 0,
        });
      }
      return graphDataMap.get(key);
    };
    for (const row of newGraphStats) bucketOf(row).new_count += +row.count;
    for (const row of wonGraphStats) bucketOf(row).won_count += +row.count;
    for (const row of lostGraphStats) bucketOf(row).lost_count += +row.count;

    // every bucket of the period, the empty ones as zeros (a lone week was drawn as a vertical line);
    // «за всё время» starts at the first deal, not in 2020, and ends today, not in 2100
    const span: { first: string | null; last: string | null }[] = await this.dealRepository.query(
      `SELECT TO_CHAR(DATE_TRUNC('${unit}', GREATEST($1::timestamp, MIN(d.created_at))), 'YYYY-MM-DD') AS first,
              TO_CHAR(DATE_TRUNC('${unit}', LEAST($2::timestamp, GREATEST(now()::timestamp, MAX(COALESCE(d.closed_at, d.created_at))))), 'YYYY-MM-DD') AS last
         FROM deal d WHERE d.deleted_at IS NULL`,
      [period.from_date, period.till_date],
    );
    if (span[0]?.first && span[0]?.last && span[0].first <= span[0].last) {
      const buckets: { date_start: string; date_end: string }[] = await this.dealRepository.query(
        `SELECT TO_CHAR(g, 'YYYY-MM-DD') AS date_start, TO_CHAR(g + INTERVAL '${bucketEnd}', 'YYYY-MM-DD') AS date_end
           FROM generate_series($1::timestamp, $2::timestamp, INTERVAL '1 ${unit}') g
          LIMIT 400`,
        [span[0].first, span[0].last],
      );
      for (const bucket of buckets) bucketOf(bucket);
    }

    const graph = Array.from(graphDataMap.values()).sort((a, b) =>
      String(a.date_start).localeCompare(String(b.date_start)),
    );

    // Deals created in the period, by stage of the active pipeline
    const dealStats = await this.dealStageRepository
      .createQueryBuilder('t0')
      .leftJoin(
        't0.deals',
        't1',
        't1.created_at >= :from_date AND t1.created_at <= :till_date',
      )
      .leftJoin('t0.collection', 't2')
      .where('t2.is_active = true')
      .select('t0.id', 'id')
      .addSelect('t0.name', 'name')
      .addSelect('COUNT(t1.id)', 'deal_count_in_stage')
      .addSelect('COALESCE(SUM(t1.budget), 0)', 'total_budget_in_stage')
      .setParameters(period)
      .groupBy('t0.id')
      .orderBy('t0.order', 'ASC')
      .getRawMany();

    // the deals of the other pipelines (and without a stage): one line, so the stages add up to the total
    const otherPipelines: { count: string; budget: string }[] = await this.dealRepository.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(d.budget), 0) AS budget
         FROM deal d
         LEFT JOIN deal_stage s ON s.id = d.stage_id
         LEFT JOIN collection c ON c.id = s.collection_id
        WHERE d.deleted_at IS NULL AND d.created_at >= $1 AND d.created_at <= $2 AND c.is_active IS NOT TRUE`,
      [period.from_date, period.till_date],
    );
    if (Number(otherPipelines[0]?.count ?? 0) > 0) {
      dealStats.push({
        id: null,
        name: 'Другие воронки',
        deal_count_in_stage: otherPipelines[0].count,
        total_budget_in_stage: otherPipelines[0].budget,
      });
    }

    const totalDealStats = await this.dealRepository
      .createQueryBuilder('t0')
      .where('t0.created_at >= :from_date AND t0.created_at <= :till_date')
      .select('COUNT(t0.id)', 'total_deal_count')
      .addSelect('COALESCE(SUM(t0.budget), 0)', 'total_deal_budget')
      .setParameters(period)
      .getRawOne();

    // Closed in the period (by closing date), won and lost apart
    const closedStats = await this.dealRepository
      .createQueryBuilder('t0')
      .leftJoin('t0.stage', 't1')
      .where('t0.closed_at IS NOT NULL')
      .andWhere('t0.closed_at >= :from_date AND t0.closed_at <= :till_date')
      .select(
        'COUNT(t0.id) FILTER (WHERE t1.kind = :won_stage)',
        'won_deal_count',
      )
      .addSelect(
        'COALESCE(SUM(t0.budget) FILTER (WHERE t1.kind = :won_stage), 0)',
        'won_deal_budget',
      )
      .addSelect(
        'COUNT(t0.id) FILTER (WHERE t1.kind = :lost_stage)',
        'lost_deal_count',
      )
      .addSelect(
        'COALESCE(SUM(t0.budget) FILTER (WHERE t1.kind = :lost_stage), 0)',
        'lost_deal_budget',
      )
      .setParameters({
        ...period,
        won_stage: wonStageName,
        lost_stage: lostStageName,
      })
      .getRawOne();

    // Deals created in the period, by responsible employee
    const userDealStats = await this.userRepository
      .createQueryBuilder('t0')
      .leftJoin(
        't0.assigned_deals',
        't1',
        't1.created_at >= :from_date AND t1.created_at <= :till_date',
      )
      .where('t0.role IN (:...roles)', { roles: STAFF_ROLES })
      .select('t0.id', 'id')
      .addSelect('t0.username', 'username')
      .addSelect('COUNT(t1.id)', 'deal_count')
      .addSelect('COALESCE(SUM(t1.budget), 0)', 'deal_budget')
      .setParameters(period)
      .groupBy('t0.id')
      .orderBy('t0.username', 'ASC')
      .getRawMany();

    // Clients in the deals of the period, by the deal's responsible employee (it was all time whatever the period)
    const contactStats = await this.userRepository
      .createQueryBuilder('t0')
      .leftJoin('t0.assigned_deals', 't1', 't1.created_at >= :from_date AND t1.created_at <= :till_date')
      .leftJoin('t1.ctr_agents', 't2')
      .leftJoin('t1.company', 't3')
      .select('t0.id', 'id')
      .addSelect('t0.username', 'username')
      .addSelect('COUNT(DISTINCT t2.id)', 'ctr_agent_count')
      .addSelect('COUNT(DISTINCT t3.id)', 'company_count')
      .where('t0.role IN (:...roles)', { roles: STAFF_ROLES })
      .setParameters(period)
      .groupBy('t0.id')
      .getRawMany();

    // New clients of the period: companies and contacts added in it
    const totalCompanyCount = await this.companyRepository
      .createQueryBuilder('t0')
      .where('t0.created_at >= :from_date AND t0.created_at <= :till_date')
      .setParameters(period)
      .getCount();
    const totalCtrAgentCount = await this.userRepository
      .createQueryBuilder('t0')
      .where('t0.role = :role', { role: RoleEnum.CTR_AGENT })
      .andWhere('t0.created_at >= :from_date AND t0.created_at <= :till_date')
      .setParameters(period)
      .getCount();

    // Task stats (tasks created in the period)
    const taskStats = await this.taskRepository
      .createQueryBuilder('t0')
      .leftJoin('t0.agent', 't1')
      .select('t1.id', 'id')
      .addSelect('t1.username', 'username')
      .addSelect('COUNT(t0.id)', 'task_count')
      .where('t0.created_at >= :from_date AND t0.created_at <= :till_date')
      .setParameters(period)
      .groupBy('t1.id')
      .getRawMany();

    const taskTypeStats = await this.taskRepository
      .createQueryBuilder('t0')
      .leftJoin('t0.type', 't1')
      .select('t1.id', 'id')
      .addSelect('t1.name', 'name')
      .addSelect('COUNT(t0.id)', 'task_count')
      .where('t0.created_at >= :from_date AND t0.created_at <= :till_date')
      .setParameters(period)
      .groupBy('t1.id')
      .getRawMany();

    const totalTaskCount = await this.taskRepository
      .createQueryBuilder('t0')
      .where('t0.created_at >= :from_date AND t0.created_at <= :till_date')
      .setParameters(period)
      .getCount();

    return {
      graph,
      deals: {
        total_stats: {
          total_deal_count: +totalDealStats.total_deal_count,
          total_deal_budget: +totalDealStats.total_deal_budget,
          won_deal_count: +closedStats.won_deal_count,
          won_deal_budget: +closedStats.won_deal_budget,
          lost_deal_count: +closedStats.lost_deal_count,
          lost_deal_budget: +closedStats.lost_deal_budget,
        },
        stage_stats: dealStats,
        user_stats: userDealStats,
      },
      contacts: {
        total_stats: {
          total_ctr_agent_count: totalCtrAgentCount,
          total_company_count: totalCompanyCount,
        },
        user_stats: contactStats,
      },
      tasks: {
        user_stats: taskStats,
        type_stats: taskTypeStats,
        total_stats: {
          count: totalTaskCount,
        },
      },
    };
  }
}
