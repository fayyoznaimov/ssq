<script setup lang="ts">
/**
 * «Колонки»: which columns of a list are shown (BaseTable with `column-picker`). A checkbox per column and
 * «Показать все»; a column marked `fixed` (the name of the row) is always shown. The panel lies over the page
 * (teleported to <body>, fixed): the tables scroll sideways in boxes with overflow, an absolute panel was cut
 * by them. On a phone it spans the screen, like the other popovers.
 */
import { onClickOutside, onKeyStroke, useEventListener, useMediaQuery } from '@vueuse/core';

interface PickerColumn {
    name: string;
    label: string;
    // always shown: the checkbox is ticked and disabled
    fixed?: boolean;
}

const props = defineProps<{
    columns: PickerColumn[];
    // the list has columns hidden for a new user: «По умолчанию» brings that set back
    canReset?: boolean;
}>();
const emit = defineEmits<{ reset: [] }>();

// the names of the hidden columns
const hidden = defineModel<string[]>({ default: () => [] });

const open = ref(false);
const buttonRef = ref<HTMLElement>();
const panelRef = ref<HTMLElement>();
const place = ref({ top: 0, right: 0, maxHeight: 400 });
const isPhone = useMediaQuery('(max-width: 639px)');

const hiddenCount = computed(() => props.columns.filter((c) => !c.fixed && hidden.value.includes(c.name)).length);
const shownCount = computed(() => props.columns.length - hiddenCount.value);

function measure() {
    const box = buttonRef.value?.getBoundingClientRect();
    if (!box) return;
    const top = Math.round(box.bottom + 8);
    place.value = {
        top,
        right: Math.max(8, Math.round(window.innerWidth - box.right)),
        maxHeight: Math.max(200, window.innerHeight - top - 16),
    };
}

function toggleOpen() {
    if (!open.value) measure();
    open.value = !open.value;
}

function setShown(name: string, shown: boolean) {
    const rest = hidden.value.filter((n) => n !== name);
    hidden.value = shown ? rest : [...rest, name];
}

function showAll() {
    hidden.value = [];
}

onClickOutside(panelRef, (e) => {
    if (buttonRef.value?.contains(e.target as Node)) return;
    open.value = false;
});
onKeyStroke('Escape', () => { open.value = false; });
// the panel follows its button when the page scrolls or the window changes
useEventListener(window, 'resize', () => open.value && measure());
useEventListener(window, 'scroll', () => open.value && measure(), { capture: true, passive: true });
</script>

<template>
    <div class="inline-flex" data-column-picker>
        <span ref="buttonRef" class="inline-flex">
            <BaseButton
                size="sm"
                :aria-expanded="open"
                aria-haspopup="true"
                title="Показать или скрыть колонки таблицы"
                @click="toggleOpen"
            >
                <Icon name="ph:columns" class="me-1.5 size-4" />
                Колонки
                <span
                    v-if="hiddenCount"
                    class="ms-1.5 rounded-full bg-primary-500/15 px-1.5 text-xs text-primary-600 dark:text-primary-300"
                >скрыто {{ hiddenCount }}</span>
            </BaseButton>
        </span>
        <Teleport to="body">
            <Transition
                enter-active-class="transition duration-150 ease-out"
                enter-from-class="translate-y-1 opacity-0"
                enter-to-class="translate-y-0 opacity-100"
                leave-active-class="transition duration-100 ease-in"
                leave-from-class="opacity-100"
                leave-to-class="opacity-0"
            >
                <div
                    v-if="open"
                    ref="panelRef"
                    data-column-picker-panel
                    role="dialog"
                    aria-label="Колонки таблицы"
                    class="fixed z-50 flex flex-col rounded-lg border border-muted-200 bg-white shadow-xl shadow-muted-300/30 dark:border-muted-700 dark:bg-muted-800 dark:shadow-muted-800/20"
                    :class="isPhone ? 'inset-x-4' : 'w-72'"
                    :style="{
                        top: `${place.top}px`,
                        right: isPhone ? undefined : `${place.right}px`,
                        maxHeight: `${place.maxHeight}px`,
                    }"
                >
                    <div class="flex items-center justify-between gap-2 border-b border-muted-200 px-4 py-2.5 dark:border-muted-700">
                        <span class="text-sm font-medium text-muted-800 dark:text-muted-100">Колонки</span>
                        <span class="text-xs text-muted-400">видно {{ shownCount }} из {{ columns.length }}</span>
                    </div>
                    <ul class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-3">
                        <li v-for="column in columns" :key="column.name" data-column-picker-item :data-column="column.name">
                            <BaseCheckbox
                                :model-value="column.fixed || !hidden.includes(column.name)"
                                :disabled="column.fixed"
                                :label="column.fixed ? `${column.label} (всегда)` : column.label"
                                color="primary"
                                @update:model-value="setShown(column.name, !!$event)"
                            />
                        </li>
                    </ul>
                    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-muted-200 px-4 py-2.5 dark:border-muted-700">
                        <span class="text-xs text-muted-400">Запоминается в этом браузере</span>
                        <span class="flex shrink-0 items-center gap-2 whitespace-nowrap">
                            <BaseButton v-if="props.canReset" size="sm" data-column-picker-reset @click="emit('reset')">
                                По умолчанию
                            </BaseButton>
                            <BaseButton size="sm" :disabled="!hiddenCount" @click="showAll">
                                Показать все
                            </BaseButton>
                        </span>
                    </div>
                </div>
            </Transition>
        </Teleport>
    </div>
</template>
