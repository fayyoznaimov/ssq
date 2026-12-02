<template>
    <!-- On the border between the left panel and the history (PC only): hides the panel, the history gets the width -->
    <div class="relative hidden lg:flex w-8 shrink-0 justify-center">
        <span
            class="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-muted-200/70 dark:bg-muted-700/60"
            aria-hidden="true"
        />
        <button
            type="button"
            data-panel-toggle
            class="relative z-10 mt-1 flex size-7 items-center justify-center rounded-full border border-muted-200 bg-white text-muted-500 shadow-sm transition-colors hover:border-primary-500 hover:text-primary-500 dark:border-muted-700 dark:bg-muted-800 dark:text-muted-400"
            :title="collapsed ? 'Показать панель карточки' : 'Скрыть панель: история станет шире'"
            :aria-label="collapsed ? 'Показать панель карточки' : 'Скрыть панель карточки'"
            :aria-expanded="!collapsed"
            @click="emit('toggle')"
        >
            <Icon
                :name="collapsed ? 'ph:caret-double-right' : 'ph:caret-double-left'"
                class="size-4"
            />
        </button>
    </div>
</template>

<script setup lang="ts">
defineProps<{ collapsed: boolean }>();
const emit = defineEmits<{ (e: "toggle"): void }>();
</script>
