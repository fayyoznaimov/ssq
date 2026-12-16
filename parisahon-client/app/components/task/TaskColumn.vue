<script setup lang="ts">
import Draggable from 'vuedraggable';

import type { Task } from '~/types/deal';

import { dropDay, type TaskDay } from './taskDays';
import { isTaskOverdue, overdueText, tasksCount, taskWhen } from './taskText';

type TaskColumnType = 'overdue' | TaskDay;

const props = withDefaults(defineProps<{
    tasks: Task[];
    title: string;
    divider?: string | string[];
    color?: string | string[];
    type: TaskColumnType;
    // all the tasks of the column (the server counts them); the cards are its first pages
    total?: number;
    loadingMore?: boolean;
    // a computer: a card is dragged to another column to change its deadline (a phone only taps, as before)
    draggable?: boolean;
    // a card of the board is being dragged, from this column (`source`), and lies over this column now (`over`)
    dragging?: boolean;
    source?: boolean;
    over?: boolean;
}>(), {
    divider: 'border-muted-300 dark:border-muted-600',
    color: 'text-muted-900 dark:text-white',
    total: undefined,
    loadingMore: false,
    draggable: false,
    dragging: false,
    source: false,
    over: false,
});

/**
 * The board moves the card (pages/tasks/kanban.vue, POST /tasks/bulk): `drag-start` with the Sortable event (the
 * card and its place), `drag-end`, `dropped` — a card of another column lies here now; `more` — the next page.
 */
const emit = defineEmits<{
    (e: 'drag-start', event: { item: HTMLElement; oldIndex?: number }): void;
    (e: 'drag-end'): void;
    (e: 'dropped', task: Task): void;
    (e: 'more'): void;
}>();
const count = computed(() => props.total ?? props.tasks.length);

const taskResultModal = useModal('TaskResultModal');
const taskModal = useModal('TaskModal');

const dragOptions = {
    animation: 200,
    ghostClass: 'task-ghost',
    // the order of a column is the server's (by the time): a card is not sorted inside its own column
    sort: false,
    // a touch screen drags after a long press, so a swipe still scrolls
    delay: 200,
    delayOnTouchOnly: true,
};

// a card goes to another column only, and only to one with a day (never «Просрочено»): checked while it is dragged
const group = { name: 'tasks', pull: true, put: () => dropDay(props.type) !== null };

// while a card is dragged: the day a drop here gives it (null: no drop here)
const day = computed(() => (props.dragging && !props.source ? dropDay(props.type) : null));

/** the drop highlight: where the card may go (dashed), the column under it (solid), the columns it may not go to */
const listClass = computed(() => {
    if (day.value) {
        return props.over
            ? 'outline outline-2 outline-offset-2 outline-primary-500 bg-primary-500/10'
            : 'outline-dashed outline-2 outline-offset-2 outline-primary-400/70 bg-primary-500/5';
    }
    if (props.dragging && !props.source) return 'opacity-50';
    return props.tasks.length ? '' : 'border border-dashed border-muted-300 dark:border-muted-700';
});

function onChange(event: Record<string, any>) {
    if (event.added) emit('dropped', event.added.element as Task);
}

function client(task: Task) {
    return task.deal?.company?.name || task.company?.name || task.ctr_agent?.company?.name || '';
}

function who(task: Task) {
    return task.agent?.username || (task.group ? `группа ${task.group.name}` : '');
}

</script>
<template>
    <!-- data-drop-column: the board finds the column a dragged card lies over -->
    <div class="flex flex-col" :data-drop-column="type">
        <div class="flex flex-col items-center justify-center pt-2 pb-1.5">
            <h2 class="uppercase text-xs font-semibold text-center text-muted-800 dark:text-muted-100">{{ title }}</h2>
            <!-- while a card is dragged, the day a drop here gives it -->
            <span
                v-if="day"
                class="text-sm"
                :class="over ? 'font-medium text-primary-600 dark:text-primary-400' : 'text-muted-500 dark:text-muted-400'"
                data-drop-day
            >Срок → {{ taskWhen(day, true) }}</span>
            <span v-else class="text-sm text-muted-700 dark:text-muted-400">{{ tasksCount(count) }}</span>
        </div>
        <hr class="border-2" :class="divider">
        <!-- nothing is dropped into "overdue": a moved task gets a new date -->
        <Draggable
            v-bind="dragOptions"
            item-key="id"
            :list="props.tasks"
            tag="ul"
            :disabled="!draggable"
            :group="group"
            class="mt-2 flex flex-col gap-2 min-h-[3rem] rounded-md transition-colors"
            :class="listClass"
            @start="emit('drag-start', $event)"
            @end="emit('drag-end')"
            @change="onChange"
        >
            <template #item="{ element: task }: {element: Task, index: number}">
                <li :key="task.id" class="relative">
                    <!-- the text first, then the client and the deal, then type · deadline · who; ✓ closes it -->
                    <div
                        role="button"
                        tabindex="0"
                        class="bg-muted-200 p-2 pe-9 dark:bg-muted-800 rounded-md w-full text-left"
                        :class="draggable ? 'cursor-move' : 'cursor-pointer'"
                        @click="taskModal.open(task)"
                        @keydown.enter="taskModal.open(task)"
                    >
                        <p class="text-[13px] font-medium text-muted-900 dark:text-white break-words line-clamp-2" :title="task.label">{{ task.label }}</p>
                        <p class="text-[13px] text-muted-600 dark:text-muted-300 truncate" v-if="task.ctr_agent"><span>{{ task.ctr_agent.username }}</span><span v-if="task.ctr_agent.company">, {{ task.ctr_agent.company.name }}</span></p>
                        <p class="text-[13px] text-muted-600 dark:text-muted-300 truncate" v-else-if="client(task)">{{ client(task) }}</p>
                        <NuxtLink v-if="task.deal" :to="'/deals/' + task.deal.id" class="block text-[13px] text-blue-600 dark:text-blue-400 underline truncate" @click.stop>{{ task.deal.label }}</NuxtLink>
                        <!-- the deadline as the list shows it (taskWhen of the end): an overdue one red, with «просрочено на …» -->
                        <p class="text-xs mt-1 text-muted-500 dark:text-muted-400">
                            <span :class="color">{{ task.type?.name ?? 'Задача' }} · <span
                                :class="isTaskOverdue(task) ? 'text-red-600 dark:text-red-400 font-medium' : ''"
                                title="Срок"
                                data-task-deadline
                            >{{ taskWhen(task.end, task.allDay) }}</span><template v-if="who(task)"> · {{ who(task) }}</template></span>
                        </p>
                        <span
                            v-if="isTaskOverdue(task)"
                            class="inline-block mt-1 rounded px-1.5 py-0.5 text-xs bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300"
                        >{{ overdueText(task) }}</span>
                    </div>
                    <BaseButtonIcon
                        size="sm"
                        rounded="full"
                        class="!absolute top-1.5 end-1.5"
                        title="Выполнить"
                        @click.stop="taskResultModal.open(task)"
                    >
                        <Icon name="ph:check" class="size-4 text-green-600" />
                    </BaseButtonIcon>
                </li>
            </template>
        </Draggable>
        <div v-if="count > tasks.length" class="mt-2 flex flex-col items-center gap-1" data-column-more>
            <span class="text-xs text-muted-500 dark:text-muted-400">Показано {{ tasks.length }} из {{ count }}</span>
            <BaseButton size="sm" :loading="loadingMore" :disabled="loadingMore" @click="emit('more')">Показать ещё</BaseButton>
        </div>
    </div>
</template>

<style scoped>
/* the card being dragged, where it lands (Sortable's ghostClass: one class) */
.task-ghost {
    opacity: 0.5;
}
</style>
