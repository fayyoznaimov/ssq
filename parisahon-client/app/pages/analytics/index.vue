<template>
    <div class="flex flex-col gap-6">
        <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
            <div>
                <h1 class="text-xl text-muted-800 dark:text-white">Аналитика</h1>
                <p class="text-sm text-muted-500 dark:text-muted-400">
                    Главное за период и сравнение с прошлым периодом той же длины. Период сохраняется в остальных отчётах.
                </p>
            </div>
            <PeriodPicker :model-value="period" :all-time="false" @update:model-value="(value) => (period = value)" />
        </div>

        <!-- what needs a hand now, whatever the period (Bitrix24's counters, Pipedrive's rotting deals) -->
        <section class="flex flex-col gap-3" data-overview-attention>
            <h2 class="text-xs font-semibold uppercase text-muted-500 dark:text-muted-300">Требует внимания сейчас</h2>
            <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <NuxtLink
                    v-for="item in attention"
                    :key="item.key"
                    :to="item.to"
                    class="group rounded-lg border p-4 transition-colors"
                    :class="item.value > 0 ? item.alert : 'border-muted-200 bg-white dark:border-muted-700 dark:bg-muted-800'"
                    :data-attention="item.key"
                >
                    <span class="flex items-center gap-1.5 text-sm text-muted-600 dark:text-muted-300">
                        <Icon :name="item.icon" class="size-4" /> {{ item.label }}
                    </span>
                    <span class="mt-1 block text-3xl font-semibold tabular-nums text-muted-800 dark:text-white">
                        {{ overview ? formatNumber(item.value) : '—' }}
                    </span>
                    <span class="text-xs text-muted-500 group-hover:text-primary-600 dark:text-muted-400">{{ item.hint }}</span>
                </NuxtLink>
            </div>
        </section>

        <MonthGoal />

        <!-- the period against the one before -->
        <section class="flex flex-col gap-3" :class="isLoading ? 'opacity-60' : ''" data-overview-numbers>
            <h2 class="text-xs font-semibold uppercase text-muted-500 dark:text-muted-300">
                За период
                <span v-if="overview" class="normal-case font-normal">· прошлый: {{ formatDay(overview.previous_period.from) }} — {{ formatDay(overview.previous_period.till) }}</span>
            </h2>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <BaseCard v-for="tile in tiles" :key="tile.key" class="flex flex-col gap-1 p-4" :data-tile="tile.key">
                    <span class="text-sm text-muted-500 dark:text-muted-400">{{ tile.label }}</span>
                    <span class="text-2xl font-semibold tabular-nums text-muted-800 dark:text-white">{{ tile.value }}</span>
                    <span class="flex flex-wrap items-center gap-x-2 text-xs">
                        <span v-if="tile.delta" :class="tile.delta.tone" class="font-semibold tabular-nums">{{ tile.delta.text }}</span>
                        <span class="text-muted-400">{{ tile.note }}</span>
                    </span>
                </BaseCard>
            </div>
        </section>

        <section class="flex flex-col gap-3">
            <h2 class="text-xs font-semibold uppercase text-muted-500 dark:text-muted-300">Отчёты</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                <NuxtLink v-for="report in reports" :key="report.to" :to="{ path: report.to, query: periodQuery }" class="group">
                    <BaseCard class="p-4 h-full flex gap-3 items-start transition-colors group-hover:border-primary-500">
                        <Icon :name="report.icon" class="size-6 shrink-0 text-primary-500 mt-0.5" />
                        <div class="flex flex-col gap-1 min-w-0">
                            <span class="font-semibold text-muted-800 dark:text-white">{{ report.title }}</span>
                            <span class="text-sm text-muted-500 dark:text-muted-400">{{ report.text }}</span>
                        </div>
                    </BaseCard>
                </NuxtLink>
            </div>
        </section>
    </div>
</template>
<script lang="ts" setup>
import moment from 'moment';

import MonthGoal from '~/components/analytics/MonthGoal.vue';
import PeriodPicker from '~/components/analytics/PeriodPicker.vue';
import { spoken } from '~/utils/duration';
import { formatDay, formatNumber, formatSum } from '~/utils/format';

definePageMeta({
    authRoute: true,
    layout: 'account',
    verbose: 'Аналитика'
});

useHead({
    title: 'Аналитика'
});

type Numbers = {
    new_deals: number;
    new_budget: number;
    won: number;
    won_budget: number;
    lost: number;
    win_rate: number | null;
    average_won: number | null;
    new_clients: number;
    calls: number;
    tasks_done: number;
    first_response_median_sec: number | null;
    in_sla_share: number | null;
    waiting_now: number | null;
};

// GET /analytics/overview (AnalyticsService.overview)
type Overview = {
    period: { from: string; till: string };
    previous_period: { from: string; till: string };
    current: Numbers;
    previous: Numbers;
    now: { overdue_tasks: number; deals_without_tasks: number; stuck_deals: number; waiting_now: number };
};

const overviewService = useService('analytics/overview', { auth: true });
const { data: overview, isLoading, run } = useAsync<Overview | null>(null);
// the period of every report; «за всё время» has nothing to compare with: the current month instead
const { period } = useReportPeriod('month');
const range = computed<[string, string]>(() => period.value ?? [moment().startOf('month').format('YYYY-MM-DD'), moment().endOf('month').format('YYYY-MM-DD')]);
const periodQuery = computed(() => ({ from: range.value[0], to: range.value[1] }));

function fetchOverview() {
    // a period that runs on past today is compared up to today (half a month against half a month)
    const today = moment().format('YYYY-MM-DD');
    const till = range.value[1] > today && range.value[0] <= today ? today : range.value[1];
    run(overviewService.find({ from_date: range.value[0], till_date: till }).exec());
}

watch(range, fetchOverview);
onMounted(fetchOverview);

/** «+12 %» green when it grew (red when `lessIsBetter`), nothing without a base */
function delta(now: number | null | undefined, before: number | null | undefined, lessIsBetter = false) {
    if (now == null || before == null) return null;
    if (Number(before) === 0) return Number(now) === 0 ? null : { text: 'новое', tone: 'text-muted-500' };
    const change = Math.round(((Number(now) - Number(before)) / Math.abs(Number(before))) * 100);
    if (change === 0) return { text: '0 %', tone: 'text-muted-500' };
    const good = lessIsBetter ? change < 0 : change > 0;
    return { text: `${change > 0 ? '+' : '−'}${Math.abs(change)} %`, tone: good ? 'text-success-600 dark:text-success-400' : 'text-danger-600 dark:text-danger-400' };
}

/** the same for a share in percent: the difference in points */
function points(now: number | null | undefined, before: number | null | undefined) {
    if (now == null || before == null) return null;
    const change = Math.round(Number(now) - Number(before));
    if (change === 0) return { text: '0 п.', tone: 'text-muted-500' };
    return { text: `${change > 0 ? '+' : '−'}${Math.abs(change)} п.`, tone: change > 0 ? 'text-success-600 dark:text-success-400' : 'text-danger-600 dark:text-danger-400' };
}

const tiles = computed(() => {
    const c = overview.value?.current;
    const p = overview.value?.previous;
    const was = (text: string) => (p ? `было ${text}` : '');
    return [
        { key: 'new_deals', label: 'Новых сделок', value: c ? formatNumber(c.new_deals) : '—', delta: delta(c?.new_deals, p?.new_deals), note: p ? `${was(formatNumber(p.new_deals))} · ${formatSum(c?.new_budget)}` : '' },
        { key: 'won', label: 'Выиграно', value: c ? formatSum(c.won_budget) : '—', delta: delta(c?.won_budget, p?.won_budget), note: c ? `${formatNumber(c.won)} сд. · ${was(formatSum(p?.won_budget))}` : '' },
        { key: 'win_rate', label: 'Доля выигранных', value: c?.win_rate == null ? '—' : `${c.win_rate} %`, delta: points(c?.win_rate, p?.win_rate), note: c ? `из закрытых: ${c.won + c.lost}` : '' },
        { key: 'average_won', label: 'Средний чек', value: c?.average_won == null ? '—' : formatSum(c.average_won), delta: delta(c?.average_won, p?.average_won), note: p?.average_won == null ? '' : was(formatSum(p.average_won)) },
        { key: 'new_clients', label: 'Новых клиентов', value: c ? formatNumber(c.new_clients) : '—', delta: delta(c?.new_clients, p?.new_clients), note: p ? was(formatNumber(p.new_clients)) : '' },
        { key: 'calls', label: 'Звонков', value: c ? formatNumber(c.calls) : '—', delta: delta(c?.calls, p?.calls), note: p ? was(formatNumber(p.calls)) : '' },
        { key: 'tasks_done', label: 'Задач выполнено', value: c ? formatNumber(c.tasks_done) : '—', delta: delta(c?.tasks_done, p?.tasks_done), note: p ? was(formatNumber(p.tasks_done)) : '' },
        {
            key: 'first_response', label: 'Первый ответ клиенту', value: spoken(c?.first_response_median_sec ?? null),
            delta: delta(c?.first_response_median_sec, p?.first_response_median_sec, true),
            note: c?.in_sla_share == null ? 'медиана в рабочие часы' : `в норме ${c.in_sla_share} %`,
        },
    ];
});

const attention = computed(() => {
    const n = overview.value?.now;
    return [
        { key: 'overdue', label: 'Просрочено задач', value: n?.overdue_tasks ?? 0, icon: 'ph:warning-circle', hint: 'Открыть задачи →', to: { path: '/tasks', query: { status: 'overdue' } }, alert: 'border-red-300 bg-red-50 dark:border-red-500/40 dark:bg-red-500/10' },
        { key: 'waiting', label: 'Клиентов ждут ответа', value: n?.waiting_now ?? 0, icon: 'ph:hourglass-medium', hint: 'Открыть «Контроль» →', to: { path: '/analytics/control' }, alert: 'border-orange-300 bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/10' },
        { key: 'no_task', label: 'Сделок без задачи', value: n?.deals_without_tasks ?? 0, icon: 'ph:calendar-x', hint: 'Открыть сделки →', to: { path: '/deals', query: { preset: 'no-task' } }, alert: 'border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10' },
        { key: 'stuck', label: 'Застрявших сделок', value: n?.stuck_deals ?? 0, icon: 'ph:hourglass-simple', hint: 'Открыть сделки →', to: { path: '/deals', query: { preset: 'stuck' } }, alert: 'border-orange-300 bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/10' },
    ];
});

const reports = [
    { to: '/analytics/consolidated', icon: 'ph:chart-bar', title: 'Сводный отчет', text: 'Новые, выигранные и проигранные сделки, этапы, клиенты и задачи за период' },
    { to: '/analytics/sales', icon: 'ph:funnel', title: 'Анализ продаж', text: 'Сделки воронки по этапам: сколько дошли, доля бюджета, время в этапе, цикл сделки' },
    { to: '/analytics/goals', icon: 'ph:target', title: 'Цели', text: 'План и факт продаж групп и сотрудников за месяц, квартал и год' },
    { to: '/analytics/managers', icon: 'ph:users-three', title: 'По менеджерам', text: 'Сделки, задачи, новые клиенты, звонки и скорость ответа каждого сотрудника' },
    { to: '/analytics/calls', icon: 'ph:phone', title: 'Звонки', text: 'Входящие и исходящие звонки и их длительность' },
    { to: '/analytics/products', icon: 'ph:package', title: 'По товарам', text: 'Какие товары и на какую сумму продаются в сделках' },
    { to: '/analytics/control', icon: 'ph:timer', title: 'Контроль менеджеров', text: 'Как быстро отвечают клиентам, кто ждёт ответа' },
    { to: '/analytics/market', icon: 'ph:scales', title: 'Рынок', text: 'Цены и условия конкурентов со слов клиентов против наших цен; сводка ИИ' },
    { to: '/analytics/events', icon: 'ph:list-bullets', title: 'История событий', text: 'Кто что изменил и что произошло: события сделок, изменения данных, прав и настроек, входы' },
];
</script>
