<template>
    <!-- «Цель месяца»: the won deals of this month against the monthly plan, and where the month is heading -->
    <NuxtLink to="/analytics/goals" class="group block" data-month-goal>
        <BaseCard class="flex flex-col gap-2 p-4 transition-colors group-hover:border-primary-500">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span class="text-sm font-semibold text-muted-800 dark:text-white">Цель месяца · {{ monthLabel }}</span>
                <span class="text-sm text-muted-600 dark:text-muted-300">
                    <template v-if="!loaded">…</template>
                    <template v-else-if="goal > 0">
                        <b class="text-muted-800 dark:text-white">{{ formatSum(fact) }}</b> из {{ formatSum(goal) }} · {{ percent }}%
                    </template>
                    <template v-else><b class="text-muted-800 dark:text-white">{{ formatSum(fact) }}</b> · цель не задана</template>
                </span>
            </div>
            <div class="h-2.5 overflow-hidden rounded-full bg-muted-200 dark:bg-muted-700">
                <div class="h-full rounded-full transition-[width] duration-500" :class="barColor" :style="{ width: barWidth + '%' }" />
            </div>
            <span class="text-xs text-muted-500 dark:text-muted-400" data-month-goal-forecast>
                <template v-if="loaded && goal > 0">
                    Прогноз на конец месяца при этом темпе: {{ formatSum(forecast) }} ({{ forecastPercent }}%)
                    <template v-if="left > 0"> · осталось {{ formatSum(left) }} за {{ daysLeft }} {{ plural(daysLeft, ['день', 'дня', 'дней']) }}</template>
                </template>
                <template v-else-if="loaded">Задайте план в «Настройке целей» — здесь будет видно, успевает ли отдел</template>
            </span>
        </BaseCard>
    </NuxtLink>
</template>

<script setup lang="ts">
import moment from 'moment';

import type { ObjectiveResultStat } from '~/types/stats';
import { formatSum } from '~/utils/format';

// the same numbers as «Цели» (pages/analytics/goals): the fact — won deals closed this month, the plan — monthly
const service = useService('analytics/objectives/results');
const loaded = ref(false);
const fact = ref(0);
const goal = ref(0);

const start = moment().startOf('month');
const end = moment().endOf('month');
const monthLabel = (() => {
    const text = moment().locale('ru').format('MMMM');
    return text.charAt(0).toUpperCase() + text.slice(1);
})();
const daysInMonth = end.date();
const dayOfMonth = moment().date();
const daysLeft = daysInMonth - dayOfMonth;

const percent = computed(() => (goal.value > 0 ? Math.round((fact.value / goal.value) * 100) : 0));
// the pace of the days gone by, carried to the end of the month
const forecast = computed(() => Math.round((fact.value / Math.max(1, dayOfMonth)) * daysInMonth));
const forecastPercent = computed(() => (goal.value > 0 ? Math.round((forecast.value / goal.value) * 100) : 0));
const left = computed(() => Math.max(0, goal.value - fact.value));
const barWidth = computed(() => Math.min(100, percent.value));
// green when the month is heading to the plan, amber close to it, red far below
const barColor = computed(() => {
    if (!(goal.value > 0)) return 'bg-muted-300 dark:bg-muted-600';
    if (forecastPercent.value >= 100) return 'bg-success-500';
    return forecastPercent.value >= 80 ? 'bg-amber-400' : 'bg-rose-400';
});

function plural(n: number, forms: [string, string, string]) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    return b === 1 ? forms[0] : forms[2];
}

onMounted(async () => {
    try {
        const result: { groups: ObjectiveResultStat[] } = await service
            .find({ from_date: start.format('YYYY-MM-DD'), till_date: end.format('YYYY-MM-DD') })
            .exec();
        let budget = 0;
        let plan = 0;
        for (const group of result?.groups ?? []) {
            budget += Number(group.total_budget) || 0;
            plan += Number(group.objectives?.monthly ?? 0) || 0;
        }
        fact.value = budget;
        goal.value = plan;
    } catch {
        // the overview still works; the card says nothing about the plan
    } finally {
        loaded.value = true;
    }
});
</script>
