<template>
    <!-- the line of a card after the name of the page in the toolbar (usePageHead): «Старый клиент · сделок нет»;
         a deal: № 12, the stage chip, «на этапе 3 дня», «ждёт ответа». One line, cut with «…» when there is no room -->
    <span
        v-if="head && (head.subtitle || head.stage || head.badges?.length)"
        class="inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden align-middle text-xs font-normal text-muted-500 dark:text-muted-400"
        data-page-head
    >
        <span
            v-if="head.subtitle"
            class="truncate"
            :title="head.subtitle"
        >{{ head.subtitle }}</span>
        <StageName
            v-if="head.stage"
            class="max-w-[10rem] shrink-0"
            :name="head.stage.name"
            :color="head.stage.color"
            data-head-stage
        />
        <span
            v-if="head.stageNote"
            class="shrink-0 whitespace-nowrap"
        >{{ head.stageNote }}</span>
        <span
            v-for="badge in head.badges ?? []"
            :key="badge.key"
            class="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
            :class="badge.tone === 'danger' ? 'bg-danger-500 text-white' : badge.tone === 'warning' ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300' : 'bg-muted-200 text-muted-700 dark:bg-muted-700 dark:text-muted-100'"
            :title="badge.title"
            :data-head-badge="badge.key"
        >
            <Icon
                v-if="badge.icon"
                :name="badge.icon"
                class="size-3"
            />{{ badge.text }}
        </span>
    </span>
</template>

<script setup lang="ts">
import StageName from "~/components/history/StageName.vue";
import { usePageHeadState } from "~/composables/usePageHead";

const head = usePageHeadState();
</script>
