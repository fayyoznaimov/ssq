<template>
    <Modal
        :id="props.id"
        @shown="onShown"
        size="2xl"
    >
        <template #header>
            <div class="flex">
                <h2>
                    Выполнить задачу
                </h2>
            </div>
        </template>
        <!-- «Выполнить и следующая»: the task before is done, this is the next of today -->
        <p v-if="queueLeft !== null" class="mb-2 flex items-center gap-1 text-sm text-green-700 dark:text-green-400" data-task-queue>
            <Icon name="ph:check-circle" class="size-4 shrink-0" />
            Предыдущая выполнена. На сегодня осталось: {{ tasksCount(queueLeft) }}
        </p>
        <!-- an automatic task names the deal and its company: the deal first, the company after it -->
        <NuxtLink :href="link" class="text-sm text-blue-600 underline dark:text-blue-400" v-if="task">
            {{ [
                task.deal ? `Сделка: ${task.deal.label}` : '',
                task.ctr_agent ? `Контакт: ${task.ctr_agent.username}` : '',
                task.company ? `Компания: ${task.company.name}` : '',
            ].filter(Boolean).join(' · ') }}
        </NuxtLink>
        <!-- the whole interval (the list and the board show the deadline): «вс 13.12 11:00–11:30» -->
        <button type="button" @click="() => taskModal.open(task)" class="text-[15px] py-0.5 px-1.5 rounded-sm bg-primary-600/10 text-slate-900 block mt-1 text-left dark:text-white dark:bg-primary-400" v-if="task">
            <span data-task-span>{{ taskSpan(task.start, task.end, task.allDay) }}</span>
            <span class="ml-2">для {{ task.agent?.username || task.group?.name }}</span>
            <strong class="ml-2">{{ task.type?.name ?? 'Задача' }} </strong>&nbsp;&minus;&nbsp;<span>{{ task.label }}</span>
        </button>
        <!-- a new form for every task: the result typed for the one before does not stay -->
        <form :key="task?.id" class="flex flex-col gap-3 mt-2" id="task-result-form" @submit.prevent="onSave">
            <BaseInput label="Результат" name="result" required />
            <!-- the next step (Bitrix24 asks for one when a deal is left without; amoCRM — after a task is done):
                 on by default when this was the last open task of the deal -->
            <div v-if="task && linkOf(task)" class="rounded-md border border-muted-200 p-3 dark:border-muted-700" data-next-step>
                <label class="flex items-center gap-2 text-sm font-medium text-muted-800 dark:text-muted-100">
                    <input v-model="nextOn" type="checkbox" class="size-4 accent-primary-500" data-next-toggle>
                    Поставить следующую задачу
                    <span v-if="lastOfDeal" class="text-xs font-normal text-amber-600 dark:text-amber-400">— других открытых задач у сделки нет</span>
                </label>
                <div v-if="nextOn" class="mt-3 flex flex-col gap-2">
                    <input
                        v-model="nextLabel"
                        class="nui-focus h-9 w-full rounded-md border border-muted-300 bg-white px-3 text-sm dark:border-muted-600 dark:bg-muted-800 dark:text-white"
                        placeholder="Что сделать дальше: позвонить, отправить КП…"
                        required
                        minlength="3"
                        maxlength="255"
                        data-next-label
                    >
                    <div class="flex flex-wrap items-center gap-1.5">
                        <button
                            v-for="choice in NEXT_DAYS"
                            :key="choice.id"
                            type="button"
                            class="rounded-full border px-3 py-1 text-sm"
                            :class="nextDay === choice.id ? 'border-primary-500 bg-primary-500 text-white' : 'border-muted-300 text-muted-600 dark:border-muted-600 dark:text-muted-200'"
                            :data-next-day="choice.id"
                            @click="nextDay = choice.id"
                        >{{ choice.label }}</button>
                        <input v-model="nextTime" type="time" class="nui-focus h-8 rounded-md border border-muted-300 bg-white px-2 text-sm dark:border-muted-600 dark:bg-muted-800 dark:text-white" data-next-time>
                    </div>
                </div>
            </div>
        </form>
        <template #footer>
            <!-- «Выполнить» first: Enter in the form is «Выполнить» -->
            <div class="flex flex-wrap justify-end gap-2">
                <BaseButton
                    class="btn-primary"
                    type="submit"
                    form="task-result-form"
                    :disabled="saving"
                    @click="queue = false"
                >
                    Выполнить
                </BaseButton>
                <!-- the queue: done, and at once the next of my tasks for today (the overdue ones first) -->
                <BaseButton
                    type="submit"
                    form="task-result-form"
                    :disabled="saving"
                    title="Выполнить и сразу открыть следующую мою задачу на сегодня"
                    data-task-next
                    @click="queue = true"
                >
                    Выполнить и следующая
                    <Icon name="ph:arrow-right" class="ms-1 size-4" />
                </BaseButton>
            </div>
        </template>
    </Modal>
</template>

<script lang="ts" setup>
import moment from 'moment';

import Modal from '~/components/common/Modal.vue';
import type { Task } from '~/types/deal';
import type { PaginatedResponse } from '~/types/generics';

import { queueQuery, shiftDay } from './taskDays';
import { confirmTaskPlan, isTaskPlanCancelled } from './taskPlan';
import { tasksCount, taskSpan } from './taskText';

const props = defineProps<{ id: string; }>();
const emit = defineEmits(['saved']);

const modal = useModal(props.id);
const taskModal = useModal('TaskModal');
const taskService = useService('tasks', {auth: true});
const task = ref<Task>();
const toast = useToast('GlobalToast');
const {runAsync} = useAsync();
// the whole save: the close, the next step, the next task of the queue
const saving = ref(false);
// which button sent the form: «Выполнить и следующая» (the click comes before the submit; Enter clicks «Выполнить»)
const queue = ref(false);
// shown after «Выполнить и следующая»: how many of today's tasks are left, this one too
const queueLeft = ref<number | null>(null);

const link = computed(() => {
    if (task.value?.deal) return `/deals/${task.value.deal.id}`;
    if (task.value?.ctr_agent) return `/lists/contacts/${task.value.ctr_agent.id}`;
    if (task.value?.company) return `/lists/companies/${task.value.company.id}`;
});

/* ---------- the next step ---------- */
const NEXT_DAYS = [
    { id: 'tomorrow' as const, label: 'Завтра' },
    { id: 'in3' as const, label: 'Через 3 дня' },
    { id: 'nextWeek' as const, label: 'След. неделя' },
];
const nextOn = ref(false);
const nextLabel = ref('');
const nextDay = ref<'tomorrow' | 'in3' | 'nextWeek'>('in3');
const nextTime = ref('10:00');
const lastOfDeal = ref(false);

/** what the next task is linked to: the same deal, contact or company */
function linkOf(t: Task): { target: string; id: number } | null {
    if (t.deal?.id) return { target: 'deal', id: t.deal.id };
    if (t.ctr_agent?.id) return { target: 'ctr_agent', id: t.ctr_agent.id };
    if (t.company?.id) return { target: 'company', id: t.company.id };
    return null;
}

async function createNext(done: Task): Promise<boolean> {
    const link = linkOf(done);
    if (!link) return true;
    const [h, m] = (nextTime.value || '10:00').split(':').map(Number);
    const start = moment(shiftDay(nextDay.value)).hours(h || 0).minutes(m || 0);
    const values: Record<string, any> = {
        label: nextLabel.value.trim(),
        type_id: done.type?.id,
        link_to: link,
        assign_to: done.agent?.id ? { target: 'agent', id: done.agent.id } : done.group?.id ? { target: 'group', id: done.group.id } : undefined,
        start_time: start.toISOString(),
        end_time: start.clone().add(30, 'minutes').toISOString(),
        allDay: false,
    };
    if (!values.type_id) delete values.type_id;
    if (!values.assign_to) delete values.assign_to;
    const result = await promiseResult(confirmTaskPlan((flags) => taskService.create({ ...values, ...flags }).exec()));
    if (!result.ok) {
        if (!isTaskPlanCancelled(result.error)) toast.show({message: `Задача выполнена, но следующая не создана: ${result.error.message}`, type: 'error', timeout: 6000});
        return false;
    }
    return true;
}

async function onSave(e: Event) {
    if (!task.value || saving.value) return;
    const target = e.target as HTMLFormElement;
    const data = new FormData(target);
    const result = data.get('result');
    const done = task.value;
    const andNext = queue.value;
    saving.value = true;
    try {
        const updateResult = await promiseResult(runAsync(taskService.patch(`${done.id}/close`, {result}).exec()));
        if (!updateResult.ok) return toast.show({message: updateResult.error.message, type: 'error', timeout: 3000});
        if (nextOn.value && nextLabel.value.trim().length >= 3) await createNext(done);
        emit('saved');
        if (andNext) await openNextTask();
        else modal.close();
    } finally {
        saving.value = false;
    }
}

/**
 * «Выполнить и следующая» (a queue of the day): the window shows my next open task for today — the overdue ones
 * first, then today's, by the deadline (queueQuery); none left: it closes and says so. The same on the list, the
 * board and the calendar: each page has this window and reloads on `saved`.
 */
async function openNextTask() {
    const found = await promiseResult(taskService.find<PaginatedResponse<Task>>(queueQuery()).exec());
    if (!found.ok) {
        modal.close();
        return toast.show({message: found.error.message, type: 'error', timeout: 4000});
    }
    const next = found.value.data?.[0];
    if (!next) {
        modal.close();
        return toast.show({message: 'Задачи на сегодня закончились', type: 'success', timeout: 3000});
    }
    onShown(next);
    queueLeft.value = found.value.count;
}

function onShown(data: Task) {
    task.value = data;
    queue.value = false;
    queueLeft.value = null;
    nextOn.value = false;
    nextLabel.value = '';
    nextDay.value = 'in3';
    nextTime.value = data.start && !data.allDay ? moment(data.start).format('HH:mm') : '10:00';
    lastOfDeal.value = false;
    // the last open task of an open deal: the next step is offered at once
    if (data.deal?.id && !(data.deal as any).closed_at) {
        taskService.find<{ data: Task[] }>({ deal_id: data.deal.id, limit: 5, fields: 'short' }).exec()
            .then((list) => {
                if (task.value?.id !== data.id) return;
                const others = (list?.data ?? []).filter((t) => t.id !== data.id).length;
                lastOfDeal.value = others === 0;
                nextOn.value = others === 0;
            })
            .catch(() => undefined);
    }
}

</script>

<style scoped>

</style>
