<template>
    <!-- The head of a deal in one line: when it is folded, or above the history when the left panel is folded.
         The name, №, the stage and «ждёт ответа» (the one thing of DealHeader that must not get lost). -->
    <div class="flex min-w-0 items-center gap-2 rounded-lg border border-muted-200 bg-white px-3 py-1.5 dark:border-muted-700 dark:bg-muted-800">
        <span
            class="truncate text-sm font-semibold text-muted-800 dark:text-white"
            :title="title"
        >{{ title }}</span>
        <span
            v-if="summary"
            class="shrink-0 text-xs text-muted-500 dark:text-muted-400"
        >№ {{ summary.display_id }}</span>
        <StageName
            v-if="summary?.stage"
            class="shrink-0 max-w-[10rem]"
            :name="summary.stage.name"
            :color="summary.stage.color"
        />
        <span
            v-if="summary?.waiting"
            class="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-danger-500 px-1.5 py-0.5 text-[11px] font-semibold text-white"
            :title="'Последним написал клиент: ' + formatDateTime(summary.waiting.since)"
        >
            <Icon
                name="ph:hourglass-medium"
                class="size-3"
            />ждёт ответа
        </span>
        <span class="ms-auto" />
        <slot />
    </div>
</template>

<script setup lang="ts">
import StageName from "~/components/history/StageName.vue";
import type { DealSummary } from "~/components/history/history";
import { formatDateTime } from "~/utils/format";

defineProps<{ title: string; summary: DealSummary | null }>();
</script>
