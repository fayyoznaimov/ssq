<template>
    <!-- «+ Ещё поля (N)»: the empty custom fields of a card are hidden until asked for (cardLayout.ts useEmptyFields) -->
    <button
        v-if="count > 0"
        type="button"
        data-more-fields
        class="self-start inline-flex items-center gap-1 text-xs text-muted-500 underline-offset-2 hover:text-primary-500 hover:underline dark:text-muted-400"
        @click="emit('update:expanded', !expanded)"
    >
        <Icon
            :name="expanded ? 'ph:minus' : 'ph:plus'"
            class="size-3.5"
        />
        {{ expanded ? "Скрыть пустые поля" : `Ещё поля (${count})` }}
    </button>
</template>

<script setup lang="ts">
defineProps<{ count: number; expanded: boolean }>();
const emit = defineEmits<{ (e: "update:expanded", value: boolean): void }>();
</script>
