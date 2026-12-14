<template>
    <!-- «Напомнить, если не ответят»: a task for me in so many days when no answer came -->
    <label class="inline-flex items-center gap-1 text-xs text-muted-600 dark:text-muted-300" title="Если клиент не ответит, CRM поставит вам задачу">
        <Icon name="ph:bell-ringing" class="size-4 shrink-0" />
        <select
            :value="modelValue ?? ''"
            class="rounded-md border border-muted-300 bg-transparent px-1.5 py-1 outline-none dark:border-muted-600 dark:bg-muted-800"
            @change="onChange"
        >
            <option value="">Не напоминать</option>
            <option v-for="option of OPTIONS" :key="option.days" :value="option.days">Напомнить, если не ответят {{ option.label }}</option>
        </select>
    </label>
</template>

<script lang="ts" setup>
const OPTIONS = [
    { days: 1, label: 'за день' },
    { days: 3, label: 'за 3 дня' },
    { days: 7, label: 'за неделю' },
    { days: 14, label: 'за 2 недели' },
];

defineProps<{ modelValue: number | null }>();
const emit = defineEmits<{ (e: 'update:modelValue', value: number | null): void }>();

function onChange(e: Event) {
    const value = Number((e.target as HTMLSelectElement).value);
    emit('update:modelValue', value > 0 ? value : null);
}
</script>
