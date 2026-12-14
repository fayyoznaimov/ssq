<template>
    <div class="relative inline-flex">
        <BaseButton type="button" :disabled="props.disabled" title="Отправить позже" @click="open = !open">
            <Icon name="ph:clock" class="size-4 me-1" />
            Отправить позже
        </BaseButton>
        <div
            v-if="open"
            class="absolute bottom-full left-0 z-20 mb-2 flex w-72 flex-col gap-2 rounded-md border border-muted-200 bg-white p-3 text-sm shadow-lg dark:border-muted-700 dark:bg-muted-800"
        >
            <span class="font-medium text-muted-800 dark:text-muted-100">Когда отправить</span>
            <button
                v-for="preset of presets"
                :key="preset.label"
                type="button"
                class="rounded-md px-2 py-1 text-left hover:bg-muted-100 dark:hover:bg-muted-700"
                @click="choose(preset.at())"
            >
                {{ preset.label }} <span class="text-xs text-muted-400">{{ formatter.format(preset.at()) }}</span>
            </button>
            <label class="flex flex-col gap-1 text-xs text-muted-500">
                Своё время
                <input v-model="custom" type="datetime-local" :min="minValue" class="rounded-md border border-muted-300 bg-transparent px-2 py-1 text-sm text-muted-900 dark:border-muted-600 dark:text-white">
            </label>
            <div class="flex gap-2">
                <BaseButton size="sm" color="primary" type="button" :disabled="!custom" @click="chooseCustom">Запланировать</BaseButton>
                <BaseButton size="sm" variant="pastel" type="button" @click="open = false">Отмена</BaseButton>
            </div>
            <span class="text-[11px] text-muted-400">Письмо подождёт в «Черновиках» и уйдёт само; до этого его можно изменить или отменить.</span>
        </div>
    </div>
</template>

<script lang="ts" setup>
const props = defineProps<{ disabled?: boolean }>();
const emits = defineEmits<{ (e: 'schedule', at: string): void }>();
const toast = useToast('GlobalToast');

const open = ref(false);
const custom = ref('');
const formatter = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function at(hour: number, plusDays: number): Date {
    const date = new Date();
    date.setDate(date.getDate() + plusDays);
    date.setHours(hour, 0, 0, 0);
    return date;
}

const presets = [
    { label: 'Через час', at: () => new Date(Date.now() + 3600_000) },
    { label: 'Завтра утром', at: () => at(9, 1) },
    { label: 'Завтра после обеда', at: () => at(14, 1) },
    { label: 'В понедельник утром', at: () => at(9, ((8 - new Date().getDay()) % 7) || 7) },
];

const minValue = computed(() => {
    const date = new Date(Date.now() + 5 * 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
});

function choose(date: Date) {
    if (date.getTime() < Date.now() + 60_000) {
        return toast.show({ message: 'Выберите время позже, чем через минуту', type: 'error', timeout: 4000 });
    }
    open.value = false;
    emits('schedule', date.toISOString());
}

function chooseCustom() {
    const date = new Date(custom.value);
    if (Number.isNaN(date.getTime())) return;
    choose(date);
}
</script>
