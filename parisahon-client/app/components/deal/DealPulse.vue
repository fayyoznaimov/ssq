<script setup lang="ts">
import { plural } from '~/utils/format';

/**
 * Two small marks of an open deal, as Bitrix24 / Pipedrive show them on a card: «Нет задачи» (nothing is
 * planned: the next step is missing) and «Застряла N дн» (nothing happened longer than its stage allows).
 * The API fills no_task and stuck_days (deal.service.ts withPulse); a closed deal has neither.
 */
const props = defineProps<{
    deal: { no_task?: boolean; stuck_days?: number | null; last_activity_at?: string | null };
}>();

const stuckTitle = computed(() => {
    const days = props.deal.stuck_days ?? 0;
    return `Ничего не происходило ${days} ${plural(days, 'день', 'дня', 'дней')}: ни письма, ни звонка, ни задачи`;
});
</script>

<template>
    <span v-if="deal.no_task || deal.stuck_days" class="flex flex-wrap gap-1" data-deal-pulse>
        <span
            v-if="deal.no_task"
            class="inline-flex items-center gap-0.5 rounded px-1.5 py-px text-[11px] font-medium leading-4 bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
            title="У сделки нет открытой задачи: следующий шаг не запланирован"
            data-pulse-no-task
        >
            <Icon name="ph:calendar-x" class="size-3" /> Нет задачи
        </span>
        <span
            v-if="deal.stuck_days"
            class="inline-flex items-center gap-0.5 rounded px-1.5 py-px text-[11px] font-medium leading-4 bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300"
            :title="stuckTitle"
            data-pulse-stuck
        >
            <Icon name="ph:hourglass-medium" class="size-3" /> Застряла {{ deal.stuck_days }} дн
        </span>
    </span>
</template>
