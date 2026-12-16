<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';

import TaskColumn from '~/components/task/TaskColumn.vue';
import TaskModal from '~/components/task/TaskModal.vue';
import TaskResultModal from '~/components/task/TaskResultModal.vue';
import { dayRange, dropDay, taskDayEdges, type TaskDay } from '~/components/task/taskDays';
import type { Task } from '~/types/deal';
import type { PaginatedResponse } from '~/types/generics';

/**
 * The board by deadline (amoCRM's «Задачи», Bitrix24's «Сроки»): overdue, today, tomorrow, this week, next
 * week, later. Each column asks the API for its own tasks (GET /tasks?type=overdue / day_from&day_till,
 * fields=short) and shows the first PAGE with its total, «Показать ещё» loads the next ones. The board used
 * to load every open task of the filters (2 500 tasks: 6 requests one after another, 3.6 MB) on every change.
 * On a computer a card dragged to another column gets that column's day (onDropped).
 */
const props = withDefaults(defineProps<{
    tasks: PaginatedResponse<Task>;
    tasksLoading: boolean;
    baseQuery?: Record<string, any>;
    reloadKey?: number;
}>(), { baseQuery: () => ({}), reloadKey: 0 });

const emits = defineEmits(['fetchTasks']);

// the shell (pages/tasks.vue) keeps the filters and tells the board when to load (baseQuery / reloadKey)
const BOARD_QUERY = { board: true };
const PAGE = 30;

type ColumnId = 'overdue' | TaskDay;
interface BoardColumn {
    id: ColumnId;
    title: string;
    divider?: string;
    color?: string;
    items: Task[];
    count: number;
    loading: boolean;
}

const columns = reactive<BoardColumn[]>([
    { id: 'overdue', title: 'Просроченные задачи', divider: 'border-red-400', color: 'text-red-400', items: [], count: 0, loading: false },
    { id: 'today', title: 'Задачи на сегодня', divider: 'border-green-600 dark:border-green-400', color: 'text-green-600 dark:text-green-400', items: [], count: 0, loading: false },
    { id: 'tomorrow', title: 'Задачи на завтра', items: [], count: 0, loading: false },
    { id: 'thisWeek', title: 'Задачи на эту неделю', items: [], count: 0, loading: false },
    { id: 'nextWeek', title: 'Задачи на следующую неделю', items: [], count: 0, loading: false },
    { id: 'later', title: 'Задачи на будущее', items: [], count: 0, loading: false },
]);

const tasksService = useService('tasks', { auth: true });
const bulkService = useService('tasks/bulk', { auth: true });
const toast = useToast('GlobalToast');
const { refresh: refreshBadge } = useTaskBadge();
const loading = ref(false);
let run = 0;

function columnQuery(column: BoardColumn, skip: number, limit = PAGE): Record<string, any> {
    const query: Record<string, any> = { ...props.baseQuery, fields: 'short', skip, limit };
    if (column.id === 'overdue') {
        query.type = 'overdue';
        // the longest overdue first
        query.sort = { end_time: 1 };
    } else {
        Object.assign(query, dayRange(column.id, taskDayEdges()));
        query.sort = { start_time: 1 };
    }
    return query;
}

/** Every column again, its first page (a filter, a live change, a closed task). */
async function load() {
    const mine = ++run;
    loading.value = true;
    const results = await Promise.all(columns.map((column) =>
        promiseResult(tasksService.find<PaginatedResponse<Task>>(columnQuery(column, 0)).exec())));
    if (mine !== run) return;
    loading.value = false;
    let failed = '';
    results.forEach((result, i) => {
        if (!result.ok) {
            failed = result.error.message;
            return;
        }
        columns[i].items = result.value.data;
        columns[i].count = result.value.count;
    });
    if (failed) toast.show({ message: failed, type: 'error', timeout: 4000 });
}

// one column again (a card moved in or out of it): as many cards as it shows
const columnRuns: Partial<Record<ColumnId, number>> = {};

async function loadColumn(column: BoardColumn) {
    const mine = (columnRuns[column.id] = (columnRuns[column.id] ?? 0) + 1);
    const result = await promiseResult(tasksService.find<PaginatedResponse<Task>>(
        columnQuery(column, 0, Math.max(PAGE, column.items.length))).exec());
    if (mine !== columnRuns[column.id] || !result.ok) return;
    column.items = result.value.data;
    column.count = result.value.count;
}

async function more(column: BoardColumn) {
    column.loading = true;
    const result = await promiseResult(tasksService.find<PaginatedResponse<Task>>(columnQuery(column, column.items.length)).exec());
    column.loading = false;
    if (!result.ok) return toast.show({ message: result.error.message, type: 'error', timeout: 4000 });
    const seen = new Set(column.items.map((t) => t.id));
    column.items = [...column.items, ...result.value.data.filter((t) => !seen.has(t.id))];
    column.count = result.value.count;
}

function reload() {
    // the counters and the menu number too
    emits('fetchTasks', BOARD_QUERY);
}

/* ---------- a card dragged to another day (a computer; a phone opens the card by a tap, as before) ---------- */
const isPhone = useMediaQuery('(max-width: 639px)');
// the column a card is dragged from and the column it lies over now (the drop highlight)
const drag = reactive<{ from: ColumnId | ''; over: ColumnId | '' }>({ from: '', over: '' });
// where the dragged card came from, kept after the drop: vuedraggable reports the drop (`change`) a tick after
// Sortable's `end`
let started: { from: ColumnId; index: number } | null = null;
let dragged: HTMLElement | null = null;
let frame = 0;
// a live change while a card is dragged: the board loads after the drop
let missedLoad = false;

function onDragStart(column: BoardColumn, event: { item: HTMLElement; oldIndex?: number }) {
    drag.from = column.id;
    drag.over = '';
    started = { from: column.id, index: event.oldIndex ?? 0 };
    dragged = event.item;
}

function onDragEnd() {
    drag.from = '';
    drag.over = '';
    dragged = null;
    if (missedLoad) {
        missedLoad = false;
        load();
    }
}

/** Sortable carries the card itself from list to list: the column it is in now is where a drop puts it. */
function trackOver() {
    if (!drag.from || frame) return;
    frame = requestAnimationFrame(() => {
        frame = 0;
        const id = (dragged?.closest('[data-drop-column]')?.getAttribute('data-drop-column') ?? '') as ColumnId | '';
        drag.over = id && id !== drag.from && dropDay(id) ? id : '';
    });
}

type BulkAnswer = { done: number; failed?: { id: number; message?: string }[] };

/**
 * A card dropped on another column: its deadline goes to the column's day (POST /tasks/bulk, action move: the
 * time of day and the length stay; on «Сегодня» a time already gone starts now). Then the two columns load
 * again and the menu number follows. A refused move (no right to change the task) puts the card back where it
 * was and says why.
 */
async function onDropped(target: BoardColumn, task: Task) {
    const from = started;
    started = null;
    const source = from ? columns.find((c) => c.id === from.from) : undefined;
    if (!from || !source || source === target) return;
    const index = from.index;
    const day = dropDay(target.id);
    source.count = Math.max(0, source.count - 1);
    target.count += 1;
    // the card leaves its old column in the same drop: nothing is put back before that
    await nextTick();
    const result = day ? await promiseResult(bulkService.create<BulkAnswer>({ ids: [task.id], action: 'move', day }).exec()) : null;
    const failed = result?.ok ? result.value.failed?.find((f) => f.id === task.id) : undefined;
    if (!result?.ok || failed) {
        target.items = target.items.filter((t) => t.id !== task.id);
        target.count = Math.max(0, target.count - 1);
        if (!source.items.some((t) => t.id === task.id)) source.items.splice(Math.min(index, source.items.length), 0, task);
        source.count += 1;
        const why = failed
            ? (/[А-Яа-яЁё]/.test(failed.message ?? '') ? failed.message : 'Нет прав менять эту задачу')
            : result && !result.ok ? result.error.message : 'Сюда задачу перенести нельзя';
        toast.show({ message: `Задача не перенесена. ${why}`, type: 'error', timeout: 6000 });
        return;
    }
    await Promise.all([loadColumn(source), loadColumn(target)]);
    refreshBadge();
}

watch(() => [props.baseQuery, props.reloadKey], () => {
    // not under a dragged card
    if (drag.from) {
        missedLoad = true;
        return;
    }
    load();
});
onMounted(reload);
</script>
<template>
    <div>
        <TaskResultModal id="TaskResultModal" @saved="reload" />
        <TaskModal @save="reload" id="TaskModal" />
        <BasePlaceload v-show="loading" class="h-1 w-full mb-2" />
        <!-- this week, next week and later share the fourth column; a phone hides the empty ones.
             The capture phase: Sortable stops dragover inside its lists -->
        <ul
            class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
            data-task-board
            @dragover.capture="trackOver"
            @touchmove.capture.passive="trackOver"
        >
            <li v-for="column in columns.slice(0, 3)" :key="column.id" :class="column.count ? '' : 'hidden sm:block'">
                <TaskColumn
                    :tasks="column.items"
                    :total="column.count"
                    :title="column.title"
                    v-bind="column.divider ? { divider: column.divider, color: column.color } : {}"
                    :type="column.id"
                    :loading-more="column.loading"
                    :draggable="!isPhone"
                    :dragging="!!drag.from"
                    :source="drag.from === column.id"
                    :over="drag.over === column.id"
                    @drag-start="onDragStart(column, $event)"
                    @drag-end="onDragEnd"
                    @dropped="onDropped(column, $event)"
                    @more="more(column)"
                />
            </li>
            <li>
                <ul class="flex flex-col gap-6">
                    <li v-for="column in columns.slice(3)" :key="column.id" :class="column.count ? '' : 'hidden sm:block'">
                        <TaskColumn
                            :tasks="column.items"
                            :total="column.count"
                            :title="column.title"
                            :type="column.id"
                            :loading-more="column.loading"
                            :draggable="!isPhone"
                            :dragging="!!drag.from"
                            :source="drag.from === column.id"
                            :over="drag.over === column.id"
                            @drag-start="onDragStart(column, $event)"
                            @drag-end="onDragEnd"
                            @dropped="onDropped(column, $event)"
                            @more="more(column)"
                        />
                    </li>
                </ul>
            </li>
        </ul>
        <p v-if="!loading && columns.every((c) => !c.count)" class="mt-4 text-sm text-muted-500 sm:hidden">Открытых задач нет.</p>
    </div>
</template>
