import moment from 'moment';

/**
 * The days of the task board and of the quick filters (amoCRM / Bitrix24 «Сроки»): a task is overdue when
 * its deadline passed; otherwise its day is its start, or today once it has started. The same edges go to
 * the API (GET /tasks?day_from&day_till, GET /tasks/counters?edges), so the numbers and the columns match.
 */
export type TaskDay = 'today' | 'tomorrow' | 'thisWeek' | 'nextWeek' | 'later';

export interface TaskDayEdges {
    today: moment.Moment;
    tomorrow: moment.Moment;
    after: moment.Moment;
    nextWeek: moment.Moment;
    future: moment.Moment;
}

export function taskDayEdges(now = moment()): TaskDayEdges {
    const today = now.clone().startOf('day');
    const nextWeek = today.clone().add(1, 'week').startOf('isoWeek');
    return {
        today,
        tomorrow: today.clone().add(1, 'day'),
        after: today.clone().add(2, 'day'),
        nextWeek,
        future: nextWeek.clone().add(1, 'week'),
    };
}

/** `edges` of GET /tasks/counters: tomorrow, the day after, next week, the week after (ISO, comma-separated). */
export function edgesParam(edges = taskDayEdges()): string {
    return [edges.tomorrow, edges.after, edges.nextWeek, edges.future].map((m) => m.toISOString()).join(',');
}

/** day_from / day_till of GET /tasks for a day of the board (open tasks, not overdue). */
export function dayRange(day: TaskDay, edges = taskDayEdges()): { day_from?: string; day_till?: string } {
    const iso = (m: moment.Moment) => m.toISOString();
    const maxOf = (a: moment.Moment, b: moment.Moment) => (a.isAfter(b) ? a : b);
    switch (day) {
        case 'today': return { day_till: iso(edges.tomorrow) };
        case 'tomorrow': return { day_from: iso(edges.tomorrow), day_till: iso(edges.after) };
        case 'thisWeek': return { day_from: iso(edges.after), day_till: iso(edges.nextWeek) };
        case 'nextWeek': return { day_from: iso(maxOf(edges.after, edges.nextWeek)), day_till: iso(edges.future) };
        case 'later': return { day_from: iso(maxOf(edges.after, edges.future)) };
    }
}

/**
 * The day a card dropped on a column of the board moves to (YYYY-MM-DD, `day` of POST /tasks/bulk, which keeps the
 * time of day and the length): the first day of the column — today, tomorrow, the day after tomorrow, next Monday,
 * the Monday after next week. On Sunday next Monday is «Завтра», so «След. неделя» starts on Tuesday (as dayRange).
 * null: the column takes no drop — «Просрочено», and «Эта неделя» once the day after tomorrow is next week
 * (Saturday, Sunday: the column is empty then).
 */
export function dropDay(column: 'overdue' | TaskDay, edges = taskDayEdges()): string | null {
    const day = (m: moment.Moment) => m.format('YYYY-MM-DD');
    switch (column) {
        case 'today': return day(edges.today);
        case 'tomorrow': return day(edges.tomorrow);
        case 'thisWeek': return edges.after.isBefore(edges.nextWeek) ? day(edges.after) : null;
        case 'nextWeek': return day(moment.max(edges.after, edges.nextWeek));
        case 'later': return day(moment.max(edges.after, edges.future));
        default: return null;
    }
}

/**
 * GET /tasks of «Выполнить и следующая»: my next open task to do today — the overdue ones and today's (its day is
 * today: it starts before tomorrow), the earliest deadline first, so the overdue ones come first; `count` — how many
 * are left. A plain end of today, not tomorrow 00:00: tomorrow's all-day tasks start at 00:00.
 */
export function queueQuery(edges = taskDayEdges()): Record<string, any> {
    return {
        mine: true,
        till_date: edges.tomorrow.clone().subtract(1, 'ms').toISOString(),
        sort: { end_time: 1 },
        fields: 'short',
        limit: 1,
    };
}

/** The counters of GET /tasks/counters. */
export interface TaskCounters {
    open: number;
    overdue: number;
    today: number;
    tomorrow: number;
    this_week: number;
    next_week: number;
    later: number;
    closed_today: number;
}

/** «Перенести»: the day a quick choice moves a task to (YYYY-MM-DD). */
export function shiftDay(choice: 'tomorrow' | 'in3' | 'nextWeek'): string {
    const today = moment().startOf('day');
    if (choice === 'tomorrow') return today.clone().add(1, 'day').format('YYYY-MM-DD');
    if (choice === 'in3') {
        // three working days ahead (Monday to Saturday, as the control's working week)
        const day = today.clone();
        let left = 3;
        while (left > 0) {
            day.add(1, 'day');
            if (day.isoWeekday() !== 7) left -= 1;
        }
        return day.format('YYYY-MM-DD');
    }
    return today.clone().add(1, 'week').startOf('isoWeek').format('YYYY-MM-DD');
}
