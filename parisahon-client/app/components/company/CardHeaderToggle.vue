<template>
    <!-- folds the head of a card to one line and back (remembered, cardLayout.ts) -->
    <button
        type="button"
        data-header-toggle
        class="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-400 transition-colors hover:bg-muted-100 hover:text-primary-500 dark:hover:bg-muted-700"
        :title="collapsed ? 'Развернуть шапку' : 'Свернуть шапку'"
        :aria-label="collapsed ? 'Развернуть шапку' : 'Свернуть шапку'"
        :aria-expanded="!collapsed"
        @click="emit('toggle')"
    >
        <Icon
            :name="collapsed ? 'ph:caret-down' : 'ph:caret-up'"
            class="size-4"
        />
    </button>
</template>

<script setup lang="ts">
defineProps<{ collapsed: boolean }>();
const emit = defineEmits<{ (e: "toggle"): void }>();
</script>
