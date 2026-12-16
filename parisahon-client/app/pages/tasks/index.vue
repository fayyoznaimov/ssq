<template>
    <div>
        <div class="flex flex-col gap-3">
            <!-- quick filters with their numbers (amoCRM, Bitrix24 «Сроки»): the status was in the funnel only -->
            <div class="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 sm:flex-wrap sm:overflow-visible" data-task-chips>
                <button
                    v-for="chip in chips"
                    :key="chip.id"
                    type="button"
                    class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors"
                    :class="activeChip === chip.id
                        ? 'border-primary-500 bg-primary-500 text-white'
                        : 'border-muted-200 bg-white text-muted-600 hover:border-primary-500 hover:text-primary-600 dark:border-muted-700 dark:bg-muted-800 dark:text-muted-200'"
                    :aria-pressed="activeChip === chip.id"
                    :data-chip="chip.id"
                    @click="pickChip(chip.id)"
                >
                    {{ chip.label }}
                    <span
                        v-if="chip.count !== null && chip.count !== undefined"
                        class="text-xs tabular-nums"
                        :class="activeChip === chip.id ? 'text-white/80' : chip.alert && chip.count ? 'text-red-500 font-semibold' : 'text-muted-400'"
                    >{{ chip.count }}</span>
                </button>
            </div>
            <div class="flex flex-wrap items-center gap-3">
                <!-- «Срок»: the task's span (start..deadline) touches these days; «Создана»: when it was set -->
                <DateSelect
                    v-model:start="filters.fromDate"
                    v-model:end="filters.tillDate"
                    label="Срок"
                />
                <DateSelect
                    v-model:start="filters.createdFrom"
                    v-model:end="filters.createdTill"
                    label="Создана"
                />
                <!-- a link from the desktop: the tasks done in its period -->
                <BaseButton
                    v-if="filters.closedFrom || filters.closedTill"
                    title="Снять фильтр"
                    @click="clearClosed"
                >
                    Выполнены {{ closedPeriod }}
                    <Icon name="ph:x" class="ms-1" />
                </BaseButton>
                <PerPageSelect v-model="filters.perPage" />
                <span class="ms-auto text-xs text-muted-400" data-task-count>Найдено: {{ tasks.count }}</span>
            </div>

            <!-- what is ticked: done, moved or handed over at once (POST /tasks/bulk) -->
            <div
                v-if="selected.length"
                class="flex flex-wrap items-center gap-2 rounded-md bg-primary-500/10 px-3 py-1.5 text-sm text-muted-700 dark:text-muted-100"
                data-bulk-bar
            >
                <span>Выбрано: {{ selected.length }}</span>
                <template v-if="bulkMode === 'close'">
                    <input
                        v-model="bulkResult"
                        class="nui-focus h-8 min-w-[12rem] flex-1 rounded-md border border-muted-300 bg-white px-2 text-sm dark:border-muted-600 dark:bg-muted-800"
                        placeholder="Результат (необязательно)"
                        data-bulk-result
                        @keydown.enter.prevent="runBulk({action: 'close', result: bulkResult})"
                    >
                    <BaseButton size="sm" color="primary" :loading="bulkBusy" data-bulk-close-confirm @click="runBulk({action: 'close', result: bulkResult})">Выполнить</BaseButton>
                    <BaseButton size="sm" @click="bulkMode = ''">Отмена</BaseButton>
                </template>
                <template v-else>
                    <BaseButton size="sm" :disabled="bulkBusy" data-bulk-close @click="bulkMode = 'close'">
                        <Icon name="ph:check" class="me-1 size-4 text-green-600" /> Выполнить
                    </BaseButton>
                    <BaseDropdown variant="button" label="Перенести" placement="bottom-start" data-bulk-move>
                        <BaseDropdownItem v-for="choice in moveChoices" :key="choice.id" :title="choice.label" @click="runBulk({action: 'move', day: shiftDay(choice.id)})" />
                    </BaseDropdown>
                    <select
                        class="nui-focus h-8 rounded-md border border-muted-300 bg-white px-2 text-sm dark:border-muted-600 dark:bg-muted-800"
                        data-bulk-assign
                        @focus="loadStaff"
                        @change="onAssign"
                    >
                        <!-- selected: the staff come on focus, and a select of disabled options only shows nothing -->
                        <option value="" disabled selected>Передать…</option>
                        <option v-for="person in staff" :key="person.id" :value="person.id">{{ person.username }}</option>
                    </select>
                    <BaseButton size="sm" @click="selected = []">Снять выделение</BaseButton>
                </template>
            </div>

            <div class="relative overflow-x-auto">
                <BaseTable
                    v-model:sortBy="filters.sortBy"
                    v-model:selected="selected"
                    :columns="columns"
                    :data="tasks.data"
                    :loading="tasksLoading"
                    class="flex-auto"
                    id="tasks"
                    column-picker
                    :bulk-actions="!showsClosed"
                >
                    <!-- the deadline; an overdue one says by how much (only this cell is red, not the row) -->
                    <template #end_time="{item}">
                        <button type="button" class="text-left" @click="taskModal.open(item)">
                            <span :class="isTaskOverdue(item) ? 'text-red-600 dark:text-red-400 font-medium' : ''">
                                {{ taskWhen(item.end, item.allDay) }}
                            </span>
                            <span
                                v-if="isTaskOverdue(item)"
                                class="block w-max mt-0.5 rounded px-1.5 py-0.5 text-xs bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300"
                            >{{ overdueText(item) }}</span>
                        </button>
                    </template>
                    <!-- the deal or the client, its company and a phone to call right from the list -->
                    <template #object="{item}">
                        <div class="flex min-w-0 flex-col">
                            <NuxtLink v-if="objectLink(item)" :to="objectLink(item)" class="truncate text-blue-600 underline dark:text-blue-400">{{ taskSubject(item) || '—' }}</NuxtLink>
                            <span v-else class="text-muted-400">—</span>
                            <span v-if="objectCompany(item)" class="truncate text-xs text-muted-500 dark:text-muted-400">{{ objectCompany(item) }}</span>
                            <a v-if="objectPhone(item)" :href="'tel:' + objectPhone(item)" class="text-xs text-muted-600 hover:text-primary-600 dark:text-muted-300" data-task-phone @click.stop>
                                <Icon name="ph:phone" class="me-0.5 inline size-3.5" />{{ formatPhone(objectPhone(item)) }}
                            </a>
                        </div>
                    </template>
                    <template #actions="{item}">
                        <div class="flex gap-1 justify-end">
                            <BaseButtonIcon
                                v-if="!item.closed_at"
                                size="md"
                                type="button"
                                title="Выполнить"
                                @click="taskResultModal.open(item)"
                            >
                                <Icon class="w-5 h-5 text-green-600" name="ph:check" />
                            </BaseButtonIcon>
                            <!-- «Перенести» in one click: tomorrow, in three working days, next week -->
                            <BaseDropdown v-if="!item.closed_at" variant="context" placement="bottom-end" data-task-move>
                                <template #button>
                                    <BaseButtonIcon size="md" type="button" title="Перенести">
                                        <Icon class="w-5 h-5" name="ph:calendar-plus" />
                                    </BaseButtonIcon>
                                </template>
                                <BaseDropdownItem v-for="choice in moveChoices" :key="choice.id" :title="choice.label" @click="moveOne(item, choice.id)" />
                                <BaseDropdownItem title="Другой день…" @click="taskModal.open(item)" />
                            </BaseDropdown>
                            <BaseButtonIcon size="md" type="button" title="Изменить" @click="taskModal.open(item)">
                                <Icon class="w-5 h-5" name="ph:pencil-simple" />
                            </BaseButtonIcon>
                        </div>
                    </template>
                </BaseTable>
                <BasePagination
                    v-if="tasks.count / filters.perPage > 1"
                    v-model:current-page="filters.currentPage"
                    class="my-2"
                    :item-per-page="filters.perPage"
                    :total-items="tasks.count"
                    :max-links-displayed="10"
                    shape="rounded"
                />
            </div>
        </div>
        <TaskModal
            id="TaskModal"
            @save="emits('fetchTasks')"
        />
        <TaskResultModal id="TaskResultModal" @saved="emits('fetchTasks')" />
    </div>
</template>

<script lang="ts" setup>
import moment from 'moment';
import type { LocationQueryValue } from 'vue-router';

import BaseTable from '~/components/common/BaseTable.vue';
import DateSelect from '~/components/common/DateSelect.vue';
import PerPageSelect from '~/components/common/PerPageSelect.vue';
import type { Column } from '~/components/common/types';
import TaskModal from '~/components/task/TaskModal.vue';
import TaskResultModal from '~/components/task/TaskResultModal.vue';
import { shiftDay, type TaskCounters, type TaskDay } from '~/components/task/taskDays';
import { isTaskOverdue, overdueText, taskSubject, taskWhen } from '~/components/task/taskText';
import type { Task, TaskFilters } from '~/types/deal';
import type { PaginatedResponse } from '~/types/generics';
import { formatPhone } from '~/utils/format';

definePageMeta({
    authRoute: true,
    layout: 'account',
    verbose: 'Задачи',
    subject: 'Task'
});

useHead({
    title: 'Задачи'
});

/** The list filters of pages/tasks.vue: the deadline, creation and done dates too, and the day of the board. */
type ListFilters = TaskFilters & { createdFrom?: string; createdTill?: string; closedFrom?: string; closedTill?: string; day?: TaskDay | '' };

const taskResultModal = useModal('TaskResultModal');
const taskModal = useModal('TaskModal');
const emits = defineEmits(['fetchTasks']);
const route = useRoute();
const toast = useToast('GlobalToast');
const tasksService = useService('tasks', {auth: true});
const { runAsync } = useAsync<Task>();

const props = defineProps<{
    filters: ListFilters;
    tasks: PaginatedResponse<Task>;
    tasksLoading: boolean;
    counters?: TaskCounters | null;
    // the options of «Статус» in the filters (the same objects, so the select shows the chosen one)
    statuses?: { label: string; value: string }[];
}>();

type ChipId = 'open' | 'overdue' | TaskDay | 'closed' | 'all';
const STATUS_LABELS: Record<string, string> = { open: 'Открытые', overdue: 'Просроченные', closed: 'Закрытые', all: 'Все статусы' };

/** the quick filters: a status, or the open tasks of a day of the board */
const chips = computed(() => {
    const c = props.counters;
    return [
        { id: 'open' as ChipId, label: 'Все открытые', count: c?.open },
        { id: 'overdue' as ChipId, label: 'Просрочено', count: c?.overdue, alert: true },
        { id: 'today' as ChipId, label: 'Сегодня', count: c?.today },
        { id: 'tomorrow' as ChipId, label: 'Завтра', count: c?.tomorrow },
        { id: 'thisWeek' as ChipId, label: 'Эта неделя', count: c?.this_week },
        { id: 'nextWeek' as ChipId, label: 'След. неделя', count: c?.next_week },
        { id: 'later' as ChipId, label: 'Позже', count: c?.later },
        { id: 'closed' as ChipId, label: 'Выполненные', count: null },
    ];
});

const activeChip = computed<ChipId>(() => (props.filters.day || props.filters.status?.value || 'open') as ChipId);

function pickChip(id: ChipId) {
    const day = ['today', 'tomorrow', 'thisWeek', 'nextWeek', 'later'].includes(id);
    const status = day ? 'open' : id;
    props.filters.day = day ? (id as TaskDay) : '';
    props.filters.status = props.statuses?.find((s) => s.value === status) ?? { label: STATUS_LABELS[status] ?? 'Открытые', value: status };
    props.filters.currentPage = 1;
    // a finished task: the latest first; an open one: the nearest deadline first
    props.filters.sortBy = status === 'closed' ? { closed_at: -1 } : { end_time: 1 };
    selected.value = [];
}

/* ---------- ticked tasks and «Перенести» ---------- */
const selected = ref<number[]>([]);
const bulkMode = ref<'' | 'close'>('');
const bulkResult = ref('');
const bulkBusy = ref(false);
const bulkService = useService('tasks/bulk', { auth: true });
const staffService = useService('users/staff', { auth: true });
const staff = ref<{ id: number; username: string }[]>([]);

const moveChoices = [
    { id: 'tomorrow' as const, label: 'На завтра' },
    { id: 'in3' as const, label: 'Через 3 рабочих дня' },
    { id: 'nextWeek' as const, label: 'На следующую неделю' },
];

async function loadStaff() {
    if (staff.value.length) return;
    try {
        const list: any = await staffService.find({}).exec();
        staff.value = (Array.isArray(list) ? list : list?.data ?? []).filter((u: any) => !u.deleted_at);
    } catch {
        staff.value = [];
    }
}

async function runBulk(body: Record<string, any>, ids = selected.value) {
    if (!ids.length || bulkBusy.value) return;
    bulkBusy.value = true;
    const result = await promiseResult(bulkService.create<{ done: number; failed: { id: number; message: string }[] }>({ ids, ...body }).exec());
    bulkBusy.value = false;
    if (!result.ok) return toast.show({ message: result.error.message, type: 'error', timeout: 4000 });
    const { done, failed } = result.value;
    if (failed.length) {
        toast.show({ message: `Готово: ${done}. Не вышло: ${failed.length} — ${failed[0].message}`, type: 'error', timeout: 6000 });
    } else if (ids.length > 1) {
        toast.show({ message: `Готово: ${done}`, type: 'success', timeout: 2500 });
    }
    bulkMode.value = '';
    bulkResult.value = '';
    selected.value = selected.value.filter((id) => failed.some((f) => f.id === id));
    emits('fetchTasks');
}

function moveOne(task: Task, choice: 'tomorrow' | 'in3' | 'nextWeek') {
    runBulk({ action: 'move', day: shiftDay(choice) }, [task.id]);
}

function onAssign(event: Event) {
    const target = event.target as HTMLSelectElement;
    const id = Number(target.value);
    target.value = '';
    if (id) runBulk({ action: 'assign', agent_id: id });
}

// another page or other filters: nothing stays ticked unseen
watch(() => [props.filters.currentPage, props.filters.status, props.filters.day, props.filters.perPage], () => { selected.value = []; });

function objectLink(item: Record<string, any>) {
    if (item.deal) return `/deals/${item.deal.id}`;
    if (item.company) return `/lists/companies/${item.company.id}`;
    if (item.ctr_agent) return `/lists/contacts/${item.ctr_agent.id}`;
    return '';
}

function objectCompany(item: Record<string, any>) {
    const name = item.deal?.company?.name || (item.deal ? item.company?.name : '') || item.ctr_agent?.company?.name || '';
    return name && name !== taskSubject(item) ? name : '';
}

function objectPhone(item: Record<string, any>) {
    return item.ctr_agent?.phone || item.company?.phone || '';
}

const closedPeriod = computed(() => {
    const day = (v?: string) => (v ? moment(v).format('DD.MM') : '…');
    return `${day(props.filters.closedFrom)}–${day(props.filters.closedTill)}`;
});

function clearClosed() {
    props.filters.closedFrom = '';
    props.filters.closedTill = '';
}

// «Результат» and «Выполнена» only where closed tasks are listed (they are empty for open ones)
const showsClosed = computed(() => ['closed', 'all'].includes(props.filters.status?.value));

const columns = computed<Column[]>(() => [
    {
        // the deadline (the cell is the slot above); sorted by end_time on the server, the nearest first
        label: 'Срок',
        name: 'end_time',
        sortable: true,
        resizable: true,
    },
    {
        label: 'Текст задачи',
        name: 'label',
        mobile: 'title',
        wrap: true,
        click(item) {
            taskModal.open(item);
        },
        resizable: true,
    },
    {
        // the deal first: an automatic task names the deal and its company (the cell is the slot #object)
        label: 'Объект',
        name: 'object',
        resizable: true,
    },
    {
        label: 'Ответственный',
        name: 'agent_id',
        click(item) {
            taskModal.open(item);
        },
        // a task of a group: the group is the assignee
        field(item) {
            return item.agent?.username || (item.group ? `Группа «${item.group.name}»` : '');
        },
        resizable: true,
    },
    {
        label: 'Тип задачи',
        name: 'type',
        mobile: 'hide',
        click(item) {
            taskModal.open(item);
        },
        field(item) {
            return item.type?.name ?? 'Задача';
        },
        resizable: true,
    },
    {
        label: 'Начало',
        name: 'start_time',
        sortable: true,
        mobile: 'hide',
        defaultHidden: true,
        field(item) {
            return taskWhen(item.start, item.allDay);
        },
        click(item) {
            taskModal.open(item);
        },
        resizable: true,
    },
    ...(showsClosed.value ? [
        {
            label: 'Результат',
            name: 'result',
            wrap: true,
            resizable: true,
        },
        {
            label: 'Выполнена',
            name: 'closed_at',
            sortable: true,
            field(item: Task) {
                return item.closed_at ? taskWhen(item.closed_at) : '';
            },
            resizable: true,
        },
    ] as Column[] : []),
    {
        label: '',
        name: 'actions',
        headerStyle: { width: '100px' },
    }
]);


async function openSingleTask(val: string | LocationQueryValue[]) {
    const id = Array.isArray(val) ? val[0] : val;
    if (!id) return;
    const result = await promiseResult(runAsync(tasksService.get(id).exec()));
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 3000});
    // GET /tasks/:id names the times start_time / end_time, the list start / end
    const task = result.value as Task;
    taskModal.open({...task, start: task.start ?? task.start_time, end: task.end ?? task.end_time});
}

onMounted(() => {
    if (route.query.id) openSingleTask(route.query.id);
    // the list: one page of the filters (the board and the calendar ask for all tasks of their view)
    emits('fetchTasks', {});
});
</script>

<style>
</style>
