<template>
    <!-- The left panel of a card collapsed (PC only): the icons of its tabs; a click opens the panel on that tab -->
    <nav
        class="hidden lg:flex w-11 shrink-0 flex-col items-center gap-1 pt-1"
        aria-label="Вкладки карточки"
        data-card-rail
    >
        <button
            v-for="tab in tabs"
            :key="tab.value"
            type="button"
            class="flex size-9 items-center justify-center rounded-lg transition-colors"
            :class="active === tab.value
                ? 'bg-primary-500/15 text-primary-600 dark:text-primary-300'
                : 'text-muted-500 hover:bg-muted-100 hover:text-primary-500 dark:text-muted-400 dark:hover:bg-muted-800'"
            :title="tab.label"
            :aria-label="tab.label"
            @click="emit('select', tab.value)"
        >
            <Icon
                :name="TAB_ICONS[tab.value] ?? 'ph:circle'"
                class="size-5"
            />
        </button>
    </nav>
</template>

<script setup lang="ts">
import { TAB_ICONS } from "~/components/company/cardLayout";

defineProps<{ tabs: { label: string; value: string }[]; active?: string }>();
const emit = defineEmits<{ (e: "select", value: string): void }>();
</script>
