<template>
    <div class="flex flex-col gap-3">
        <!-- one row: the search, the filters, the deleted ones, the columns, a new company -->
        <div class="flex flex-wrap items-center gap-2" data-list-toolbar>
            <!-- the name, ИНН, phone, e-mail, and the names, phones and e-mails of the contacts -->
            <BaseInput
                v-model="search"
                icon="ph:magnifying-glass"
                :placeholder="showTrash ? 'Название удалённой компании' : 'Название, ИНН, телефон, почта или контакт'"
                :classes="{ wrapper: 'min-w-0 flex-1 basis-56' }"
                data-list-search
            />
            <TairoPopover v-if="!showTrash" fixed size="lg">
                <BaseButton title="Сделки в периоде">
                    <Icon name="ph:funnel" />
                    <span v-if="hasPeriod" class="ms-1.5 size-2 rounded-full bg-primary-500" />
                </BaseButton>
                <template #content>
                    <div class="flex items-start flex-col gap-2 p-4">
                        <!-- a deal counts when it was open at some moment of the period -->
                        <BaseInput v-model="withDealsAtPeriodStart" type="date" label="Сделки в периоде: с" :classes="{wrapper: 'w-full'}"/>
                        <BaseInput v-model="withDealsAtPeriodEnd" type="date" label="по" :classes="{wrapper: 'w-full'}"/>
                        <div class="flex flex-wrap gap-6 mt-2">
                            <BaseSwitchThin v-model="firstInPeriod" label="Впервые в периоде" color="primary" :disabled="!hasPeriod" />
                        </div>
                        <p class="text-xs text-muted-400 max-w-xs">
                            «Впервые в периоде» — у компании не было сделок до периода. «Сумма продаж» — сумма успешных сделок компании и её контактов.
                        </p>
                    </div>
                </template>
            </TairoPopover>
            <!-- «Мои фильтры»: the quick filter, the search, the period and the order as a named set -->
            <SavedViews v-if="!showTrash" page="companies" :current="savedViewState" @apply="applySavedView" />
            <!-- deleted companies (restore one deleted by mistake): admin and manager -->
            <!-- the word only from 1536 px: with «Мои фильтры» the row did not fit a 1366 px screen -->
            <BaseButton
                v-if="canRestore"
                :title="showTrash ? 'Назад к компаниям' : 'Удалённые компании'"
                data-trash-toggle
                @click="showTrash = !showTrash"
            >
                <Icon :name="showTrash ? 'ph:arrow-left' : 'ph:trash'" class="size-4" />
                <span class="ms-1.5" :class="showTrash ? '' : 'hidden 2xl:inline'">{{ showTrash ? 'К компаниям' : 'Удалённые' }}</span>
            </BaseButton>
            <BaseButton
                v-if="!showTrash"
                :loading="exporting"
                :disabled="exporting || !(companies.count > 0)"
                title="Выгрузить в Excel все компании этого отбора"
                data-export-all
                @click="exportAll"
            >
                <Icon name="ph:microsoft-excel-logo" class="size-4" />
                <span class="ms-1.5 hidden xl:inline">Excel</span>
            </BaseButton>
            <ColumnPicker
                v-if="!showTrash && tableRef"
                :model-value="tableRef.hiddenColumns"
                :columns="tableRef.pickerColumns"
                :can-reset="tableRef.hasDefaultHidden"
                @update:model-value="tableRef.setHidden($event)"
                @reset="tableRef.resetColumns()"
            />
            <Can I="create" a="Company">
                <NuxtLink
                    v-if="!showTrash"
                    :to="{name: 'lists-companies-id', params: {id: 'new'}}"
                    class="border border-gray-300 dark:border-muted-600 rounded-md"
                >
                    <BaseButton color="primary">
                        Новая компания
                    </BaseButton>
                </NuxtLink>
            </Can>
        </div>

        <!-- the quick filters with their numbers -->
        <div
            v-if="!showTrash"
            class="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 sm:flex-wrap sm:overflow-visible"
            data-quick-filters
        >
            <button
                v-for="chip in chips"
                :key="chip.id"
                type="button"
                class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors"
                :class="quick === chip.id
                    ? 'border-primary-500 bg-primary-500 text-white'
                    : 'border-muted-200 bg-white text-muted-600 hover:border-primary-500 hover:text-primary-600 dark:border-muted-700 dark:bg-muted-800 dark:text-muted-200'"
                :title="chip.title"
                :aria-pressed="quick === chip.id"
                :data-quick="chip.id"
                @click="quick = chip.id"
            >
                {{ chip.label }}
                <span
                    v-if="chip.count !== null"
                    class="text-xs tabular-nums"
                    :class="quick === chip.id ? 'text-white/80' : 'text-muted-400'"
                >{{ chip.count }}</span>
            </button>
            <span class="ms-auto shrink-0 ps-2 text-xs text-muted-400" data-list-count>
                {{ quick === 'all' && !search.trim() && !hasPeriod ? 'Всего' : 'Найдено' }}: {{ formatNumber(companies.count ?? 0, 0, '0') }}
            </span>
        </div>
        <p v-else class="text-sm text-gray-500">
            Удалённые компании: {{ trash.count }}. Восстановленная компания возвращается в списки со своими контактами и сделками.
        </p>

        <!-- what is ticked -->
        <div
            v-if="!showTrash && selected.length"
            class="flex flex-wrap items-center gap-2 rounded-md bg-primary-500/10 px-3 py-1.5 text-sm text-muted-700 dark:text-muted-100"
            data-bulk-bar
        >
            <span>Выбрано: {{ selected.length }}</span>
            <!-- «Назначить менеджера»: the ticked companies (and their contacts) get this «Ответственный» -->
            <select
                v-model="bulkResponsible"
                class="nui-focus h-8 max-w-[14rem] rounded-md border border-muted-300 bg-white px-2 text-sm dark:border-muted-600 dark:bg-muted-800"
                :disabled="assigning"
                data-bulk-responsible
                @focus="loadStaff()"
                @change="assignSelected"
            >
                <option value="" disabled>Назначить менеджера…</option>
                <option value="none">Никто (снять)</option>
                <option v-for="person in staff" :key="person.id" :value="String(person.id)">{{ person.username }}</option>
            </select>
            <BaseButton size="sm" data-bulk-export @click="exportSelected">
                <Icon name="ph:microsoft-excel-logo" class="me-1.5 size-4" />
                Выгрузить в Excel
            </BaseButton>
            <BaseButton size="sm" @click="selected = []">Снять выделение</BaseButton>
        </div>

        <div v-if="showTrash" class="relative overflow-x-auto">
            <BaseTable
                id="companies-trash"
                v-model:sortBy="trashSortBy"
                :columns="trashColumns"
                :data="trash.data"
                :loading="trashLoading"
                class="flex-auto"
            >
                <template #actions="{item}">
                    <BaseButton size="sm" :loading="isLoadingMap[`restore-${item.id}`]" @click="restore(item)">
                        <Icon name="ph:arrow-counter-clockwise" class="me-1.5 size-4" />
                        Восстановить
                    </BaseButton>
                </template>
            </BaseTable>
        </div>
        <div v-else ref="listBox" class="companies-table relative">
            <BaseTable
                v-if="!fillersLoading"
                id="companies"
                ref="tableRef"
                v-model:sortBy="sortBy"
                v-model:selected="selected"
                :columns="columns"
                :data="companies.data"
                :loading="companiesLoading"
                :row-click="openPreview"
                :active-id="previewId"
                class="flex-auto"
                max-height="max(20rem, calc(100vh - 17.5rem))"
                column-picker
                picker-outside
                bulk-actions
                sticky-first
            >
                <template #name="{item}">
                    <span class="font-medium text-muted-800 dark:text-muted-100">{{ item.name }}</span>
                    <!-- a new client: a green dot (the column «Статус» is a tick away in «Колонки») -->
                    <span
                        v-if="!item.is_old"
                        class="ms-1.5 inline-block size-1.5 rounded-full bg-success-500 align-middle"
                        title="Новый клиент"
                        data-new-client
                    />
                    <span v-if="placeText(item)" class="ms-2 text-xs text-muted-400">{{ placeText(item) }}</span>
                </template>
                <!-- the phone calls, the envelope writes a letter (its title is the address) -->
                <template #phone="{item}">
                    <span class="flex items-center gap-2">
                        <a
                            v-if="item.phone"
                            :href="telHref(item.phone)"
                            class="hover:text-primary-600"
                            title="Позвонить"
                        >{{ formatPhone(item.phone) }}</a>
                        <NuxtLink
                            v-if="item.email"
                            :to="{ path: '/mails/new', query: { to: item.email } }"
                            class="inline-flex items-center gap-1 text-muted-400 hover:text-primary-600"
                            :title="`Написать письмо: ${item.email}`"
                            data-row-mail
                        >
                            <Icon name="ph:envelope-simple" class="size-4" />
                            <span v-if="!item.phone" class="max-w-[150px] truncate">{{ item.email }}</span>
                        </NuxtLink>
                    </span>
                </template>
                <template #last_contact_at="{item}">
                    <span
                        v-if="item.last_contact_at"
                        class="flex items-center gap-1.5"
                        :class="isQuiet(item) ? 'text-warning-600 dark:text-warning-400' : ''"
                        :title="contactTitle(item)"
                    >
                        <Icon :name="CHANNELS[item.last_contact_channel]?.icon ?? 'ph:chat-circle'" class="size-4 shrink-0 opacity-70" />
                        {{ contactText(item) }}
                        <Icon
                            :name="item.last_contact_outgoing ? 'ph:arrow-up-right' : 'ph:arrow-down-left'"
                            class="size-3 shrink-0 opacity-60"
                        />
                    </span>
                    <span v-else class="text-muted-300 dark:text-muted-500" title="С клиентом ещё не было ни писем, ни сообщений, ни звонков">нет</span>
                </template>
                <!-- the nearest open task; without one «+ задача» shows when the row is pointed at -->
                <template #next_task_at="{item}">
                    <span
                        v-if="item.next_task"
                        class="flex items-center gap-1.5"
                        :style="{ maxWidth: `${caps.task}px` }"
                        :class="isOverdue(item.next_task.start_time) ? 'text-danger-600 dark:text-danger-400' : ''"
                        :title="item.next_task.label"
                    >
                        <span class="truncate">{{ item.next_task.label }}</span>
                        <span class="shrink-0 text-xs opacity-70" :title="dueText(item.next_task.start_time)">{{ dueShort(item.next_task.start_time) }}</span>
                    </span>
                    <button
                        v-else
                        type="button"
                        class="flex items-center gap-1 text-xs text-muted-400 opacity-0 hover:text-primary-600 focus:opacity-100 group-hover:opacity-100"
                        title="Поставить задачу по этой компании"
                        data-row-task
                        @click="newTask(item)"
                    ><Icon name="ph:plus" class="size-3.5" />задача</button>
                </template>
                <template #deal_count="{item}">
                    <span v-if="Number(item.deal_count) > 0" class="flex items-center justify-end gap-1.5" :title="dealsTitle(item)" data-deals>
                        <span>{{ item.deal_count }}</span>
                        <template v-if="Number(item.live_time_value) > 0">
                            <!-- a narrow table: the sum in short («11,3 тыс.»), whole in the tooltip -->
                            <span v-if="caps.tight" class="text-xs text-muted-400" data-deals-short>{{ shortSum(item.live_time_value) }}</span>
                            <Money v-else :value="item.live_time_value" class="text-xs text-muted-400" />
                        </template>
                    </span>
                    <!-- an element, not nothing: for an empty slot the table shows its own cell, «0» -->
                    <span v-else data-deals-none />
                </template>
                <template #live_time_value="{item}">
                    <Money v-if="Number(item.live_time_value) > 0" :value="item.live_time_value" />
                    <span v-else />
                </template>
                <template #is_old="{item}">
                    <span
                        class="inline-block rounded-full px-2 align-middle text-xs leading-5"
                        :class="item.is_old
                            ? 'bg-muted-100 text-muted-600 dark:bg-muted-700 dark:text-muted-200'
                            : 'bg-success-500/15 text-success-700 dark:text-success-300'"
                    >{{ item.is_old ? 'Старый' : 'Новый' }}</span>
                </template>
                <template #actions="{item}">
                    <span class="flex items-center justify-end text-muted-300 group-hover:text-muted-600 dark:text-muted-500 dark:group-hover:text-muted-200" data-row-actions>
                        <a
                            v-if="whatsappLink(item.phone)"
                            :href="whatsappLink(item.phone)!"
                            target="_blank"
                            rel="noopener"
                            class="flex size-6 items-center justify-center rounded hover:bg-muted-100 hover:text-success-600 dark:hover:bg-muted-700"
                            title="Написать в WhatsApp"
                        ><Icon name="ph:whatsapp-logo" class="size-4" /></a>
                        <button
                            type="button"
                            class="flex size-6 items-center justify-center rounded hover:bg-muted-100 hover:text-primary-600 dark:hover:bg-muted-700"
                            title="Поставить задачу"
                            @click="newTask(item)"
                        ><Icon name="ph:calendar-plus" class="size-4" /></button>
                        <NuxtLink
                            :to="{ path: '/deals/new', query: { company: item.id, company_name: item.name } }"
                            class="flex size-6 items-center justify-center rounded hover:bg-muted-100 hover:text-primary-600 dark:hover:bg-muted-700"
                            title="Новая сделка с этой компанией"
                        ><Icon name="ph:handshake" class="size-4" /></NuxtLink>
                        <NuxtLink
                            :to="toCard(item)"
                            class="flex size-6 items-center justify-center rounded hover:bg-muted-100 hover:text-primary-600 dark:hover:bg-muted-700"
                            title="Открыть карточку"
                        ><Icon name="ph:arrow-square-out" class="size-4" /></NuxtLink>
                    </span>
                </template>
            </BaseTable>
        </div>

        <!-- under the list: how many on a page, the pages -->
        <div class="flex flex-wrap items-center justify-between gap-3">
            <PerPageSelect v-model="perPage" />
            <BasePagination
                v-if="(showTrash ? trash.count : companies.count) / perPage > 1"
                v-model:current-page="currentPage"
                :item-per-page="perPage"
                :total-items="showTrash ? trash.count : companies.count"
                :max-links-displayed="10"
                shape="rounded"
            />
        </div>

        <CompanyPreview :id="previewId" :fillers="fillers.company" @close="previewId = null" />
        <TaskModal id="CompanyListTaskModal" @save="fetchCompanies" />
    </div>
</template>

<script lang="ts" setup>
import { Can } from '@casl/vue';
import { useElementSize } from '@vueuse/core';
import { onMounted, onUnmounted } from 'vue';

import BaseTable from '~/components/common/BaseTable.vue';
import ColumnPicker from '~/components/common/ColumnPicker.vue';
import SavedViews, { useDefaultSavedView } from '~/components/common/SavedViews.vue';
import Money from '~/components/common/Money.vue';
import PerPageSelect from '~/components/common/PerPageSelect.vue';
import {type Column} from '~/components/common/types';
import {
    agoText, CHANNELS, type CompanyCounters, type CompanyRow, daysBetween, dueText, fillerValue, isOverdue, placeText,
} from '~/components/company/companyList';
import { whatsappLink } from '~/components/company/cardLayout';
import CompanyPreview from '~/components/company/CompanyPreview.vue';
import TaskModal from '~/components/task/TaskModal.vue';
import { telHref } from '~/composables/usePageHead';
import BaseInput from '~/components/form/BaseInput.vue';
import BaseSwitchThin from '~/components/form/BaseSwitchThin.vue';
import TairoPopover from '~/components/tairo/TairoPopover.vue';
import { useAsync } from '~/composables/useAsync';
import type { Filler } from '~/types/filler';
import {type PaginatedResponse} from '~/types/generics';
import { type Company, type User, UserRole } from '~/types/user';
import {debounce} from '~/utils/search';
import { formatDateTime, formatNumber, formatPhone } from '~/utils/format';
import { downloadXlsx } from '~/utils/xlsx';
import { useStaff } from '~/composables/useStaff';

definePageMeta({
    authRoute: true,
    layout: 'account',
    verbose: 'Компании',
    subject: 'Company'
});

useHead({
    title: 'Компании'
});

type DeletedCompany = {
    id: number;
    name: string;
    phone: string | null;
    email: string | null;
    inn: string | null;
    deleted_at: string;
    contact_count: number;
    deal_count: number;
};

const route = useRoute();
const app = useAppConfig();
const toast = useToast();
const currentUser = useState<User>('user');
const companiesService = useService('companies', {auth: true});
const fillersService = useService('fillers', {auth: true});
const { runWithId, isLoadingMap } = useAsync();

const search = ref('');
const perPage = ref(app.pagination.defaultPageSize);
const currentPage = ref(route.query.page ? parseInt(route.query.page as string) : 1);
const withDealsAtPeriodEnd = ref();
const withDealsAtPeriodStart = ref();
const firstInPeriod = ref();
// the quick filter above the list (one at a time)
type Quick = 'all' | 'mine' | 'new' | 'old' | 'no_deals' | 'quiet';
const quick = ref<Quick>('all');
const selected = ref<number[]>([]);
// the company open in the quick view next to the list
const previewId = ref<number | null>(null);
const tableRef = ref<InstanceType<typeof BaseTable> | null>(null);
const taskModal = useModal('CompanyListTaskModal');
const sortBy = ref<Record<string, any>>({id: -1});
const showTrash = ref(false);
const trashSortBy = ref<Record<string, any>>({});
const hasPeriod = computed(() => !!(withDealsAtPeriodStart.value || withDealsAtPeriodEnd.value));
const canRestore = computed(() => [UserRole.Admin, UserRole.Manager].includes(currentUser.value?.role as UserRole));

const { data: fillers, run: runFillers, isLoading: fillersLoading } = useAsync<{company: Filler[]}>({ company: [] });
const { data: counters, run: runCounters } = useAsync<CompanyCounters | null>(null);
const { data: companies, run: runCompanies, isLoading: companiesLoading } = useAsync<PaginatedResponse<CompanyRow>>({
    data: [],
    count: 0,
    page_size: perPage.value,
    current_page: 0,
    last_page: 0
});
const { data: trash, run: runTrash, isLoading: trashLoading } = useAsync<PaginatedResponse<DeletedCompany>>({
    data: [],
    count: 0,
    page_size: perPage.value,
    current_page: 0,
    last_page: 0
});

const toCard = (value: Company) => ({name: 'lists-companies-id', params: {id: value.id}});

const QUIET_DAYS = computed(() => counters.value?.no_contact_days ?? 30);
// The table must fit its box without a side scroll from a 1366 px screen (below FIT the caps get shorter, see
// below); at 1440 px the seven working columns take
// FIT px with the shortest caps of the long cells (the name with the place, the manager, the task), a contact of
// today shown as its time alone («12:40», as in a mailbox) and the sum of the deals in short («11,3 тыс.»). A wider
// box first gets the word «сегодня» and the whole sums back (WORDS px), then gives its spare room to the caps (in
// steps of 10 px: the columns are not rebuilt on every pixel).
const listBox = ref<HTMLElement | null>(null);
const { width: boxWidth } = useElementSize(listBox);
const FIT = 1120;
const WORDS = 100;
const caps = computed(() => {
    const box = boxWidth.value || 0;
    // a 1366 px screen (a box of about 1050 px): the long cells give up to 80 px more, so that «Сделки»
    // is in view next to the buttons of the row (a phone shows cards: nothing to give there)
    if (box >= 768 && box < FIT) {
        const short = Math.min(80, Math.ceil((FIT - box) / 10) * 10 + 10);
        return {
            name: 190 - Math.round(short * 0.4),
            task: 180 - Math.round(short * 0.4),
            agent: 100 - Math.round(short * 0.2),
            tight: true,
        };
    }
    const room = Math.max(0, box - FIT);
    const tight = room < WORDS;
    const spare = Math.floor((tight ? room : room - WORDS) / 10) * 10;
    return {
        name: 190 + Math.min(130, Math.round(spare * 0.6)),
        task: 180 + Math.min(50, Math.round(spare * 0.25)),
        agent: 100 + Math.min(60, Math.round(spare * 0.15)),
        tight,
    };
});

// while the caps are tight (up to about 1540 px) the day of the task is short, so that its name shows:
// «проср. 2 дн.» (the red says it too),
// a task of today as its time alone («16:00»), as the last contact
function dueShort(iso: string) {
    const text = dueText(iso);
    return caps.value.tight ? text.replace(/^просрочена,? /, 'проср. ').replace(/^сегодня /, '') : text;
}

const SHORT_SUM = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
const WHOLE_SUM = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

function shortSum(value: number | string) {
    return SHORT_SUM.format(Number(value));
}

function dealsTitle(company: CompanyRow) {
    const sum = Number(company.live_time_value);
    return `Сделок: ${company.deal_count}` + (sum > 0 ? `, успешных на ${WHOLE_SUM.format(sum)}` : '');
}

function contactText(company: CompanyRow) {
    const text = agoText(company.last_contact_at);
    return caps.value.tight ? text.replace(/^сегодня /, '') : text;
}

const chips = computed(() => {
    const c = counters.value;
    const n = (value?: number) => (c ? value ?? 0 : null);
    return [
        { id: 'all' as Quick, label: 'Все', count: n(c?.all), title: 'Все компании' },
        { id: 'mine' as Quick, label: 'Мои', count: n(c?.mine), title: 'Компании, где вы ответственный (без ответственного — по последней открытой сделке)' },
        { id: 'new' as Quick, label: 'Новые', count: n(c?.new), title: 'Новые клиенты' },
        { id: 'old' as Quick, label: 'Старые', count: n(c?.old), title: 'Старые клиенты' },
        { id: 'no_deals' as Quick, label: 'Без сделок', count: n(c?.no_deals), title: 'Ни одной сделки у компании и её контактов' },
        {
            id: 'quiet' as Quick,
            label: `Нет контакта ${QUIET_DAYS.value}+ дней`,
            count: n(c?.no_contact),
            title: `Ни писем, ни сообщений, ни звонков за последние ${QUIET_DAYS.value} дней`,
        },
    ];
});

const isQuiet = (company: CompanyRow) => !!company.last_contact_at && daysBetween(company.last_contact_at) >= QUIET_DAYS.value;

function contactTitle(company: CompanyRow) {
    const channel = CHANNELS[company.last_contact_channel ?? '']?.label ?? 'контакт';
    return `Последний контакт: ${channel} ${company.last_contact_outgoing ? 'клиенту' : 'от клиента'}, ${formatDateTime(company.last_contact_at)}`;
}

// «Страна» and «Город» stand next to the name; the other extra fields are a tick away in «Колонки»
const columns = computed(() => {
    const out: Column[] = [
        // the name with the place, the manager and the task are cut with «…» at the caps of this screen
        { label: 'Название', name: 'name', resizable: true, sortable: true, link: toCard, maxWidth: caps.value.name, mobile: 'title' },
        { label: 'Телефон', name: 'phone', resizable: true, sortable: true },
        { label: 'Менеджер', name: 'agent', resizable: true, sortable: true, maxWidth: caps.value.agent, field: (company: CompanyRow) => company.agent?.username ?? '' },
        // «Посл. контакт»: the full words made the column a third wider than what it shows
        { label: 'Посл. контакт', name: 'last_contact_at', resizable: true, sortable: true, mobile: 'hide' },
        { label: 'Задача', name: 'next_task_at', resizable: true, sortable: true, mobile: 'hide' },
        // how many deals and, next to it, the sum of the successful ones (of the company and of its contacts, as in the card)
        { label: 'Сделки', name: 'deal_count', resizable: true, sortable: true, align: 'right' },
        { label: 'Статус', name: 'is_old', resizable: true, sortable: true, defaultHidden: true, mobile: 'hide' },
        { label: 'Почта', name: 'email', resizable: true, sortable: true, defaultHidden: true, mobile: 'hide' },
        { label: 'Сумма продаж', name: 'live_time_value', resizable: true, sortable: true, align: 'right', defaultHidden: true, mobile: 'hide' },
    ];

    for (const filler of fillers.value.company || []) {
        out.push({
            label: filler.field,
            // a column key of its own (every extra field was "name": the same key twice)
            name: `filler-${filler.id}`,
            resizable: true,
            defaultHidden: true,
            // the extra fields stay off the phone cards (the card is the name, phone, deals and sum)
            mobile: 'hide',
            field: (company: Company) => company.company_fillers?.find((f) => f.filler?.id === filler.id)?.value,
        });
    }

    out.push({ label: 'Дата создания', name: 'created_at', dateFormat: 'MMM Do, HH:mm', resizable: true, sortable: true, defaultHidden: true, mobile: 'hide' });
    out.push({ label: '', name: 'actions', headerStyle: { width: '108px' } });

    return out;
});

const trashColumns: Column[] = [
    { label: 'Название', name: 'name', resizable: true },
    { label: 'Номер телефона', name: 'phone', resizable: true },
    { label: 'ИНН', name: 'inn', resizable: true },
    { label: 'Контактов', name: 'contact_count' },
    { label: 'Сделок', name: 'deal_count' },
    { label: 'Удалена', name: 'deleted_at', dateFormat: 'DD.MM.YYYY HH:mm' },
    { label: '', name: 'actions', headerStyle: { width: '160px' } },
];

type QueryParams = {
    skip: number;
    limit: number;
    sort: {[key in string]: string | number}
    q?: string;
    with_deals_at_period_end?: string;
    with_deals_at_period_start?: string;
    had_deals_before?: boolean;
    no_deals?: boolean;
    is_old?: boolean;
    agent?: string;
    no_contact_days?: number;
}

// The search, the filters, the page and the sorting go in one request: the search was a request of
// its own, and a page change, a filter or a live update replaced its result with the whole list.
function fetchCompanies() {
    if (showTrash.value) return fetchTrash();
    runCompanies(companiesService.find(listQuery((currentPage.value - 1) * perPage.value, perPage.value)).exec());
    runCounters(companiesService.get('counters').exec());
}

// the request of the list: this page, or (the export) any slice of the same filter and order
function listQuery(skip: number, limit: number): QueryParams {
    const query: QueryParams = {
        skip,
        limit,
        sort: sortBy.value,
    };
    const text = search.value.trim();
    if (text) query.q = text;
    if (withDealsAtPeriodEnd.value) {
        query.with_deals_at_period_end = withDealsAtPeriodEnd.value;
    }
    if (withDealsAtPeriodStart.value) {
        query.with_deals_at_period_start = withDealsAtPeriodStart.value;
    }
    // "no deals before the period" needs a period (the API answered 400 without one)
    if (firstInPeriod.value && hasPeriod.value) query.had_deals_before = false;
    if (quick.value === 'mine') query.agent = 'me';
    if (quick.value === 'new') query.is_old = false;
    if (quick.value === 'old') query.is_old = true;
    if (quick.value === 'no_deals') query.no_deals = true;
    if (quick.value === 'quiet') query.no_contact_days = QUIET_DAYS.value;
    return query;
}

function openPreview(company: CompanyRow) {
    previewId.value = company.id;
}

// «+ задача» in a row: the task window with the company already chosen, due tomorrow at 10:00
function newTask(company: CompanyRow) {
    const start = new Date();
    start.setDate(start.getDate() + 1);
    start.setHours(10, 0, 0, 0);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    taskModal.open({
        id: -1,
        label: '',
        result: null,
        closed_at: '',
        start_time: start.toISOString(),
        start: start.toISOString(),
        end_time: end.toISOString(),
        end: end.toISOString(),
        created_at: new Date().toISOString(),
        company: { id: company.id, name: company.name },
        allDay: false,
    });
}

// the export (Excel): what the list shows and every extra field
const extraFields = () => (fillers.value.company || []).filter((f) => !['страна', 'город'].includes(f.field.trim().toLowerCase()));
function exportHeader() {
    return [
        'Название', 'Страна', 'Город', 'Телефон', 'Почта', 'ИНН', 'Менеджер', 'Последний контакт', 'Канал',
        'Ближайшая задача', 'Срок задачи', 'Сделок', 'Сумма продаж', 'Статус', ...extraFields().map((f) => f.field), 'Дата создания',
    ];
}
function exportLine(company: CompanyRow) {
    const extra = extraFields();
    return [
        company.name,
        fillerValue(company, 'Страна'),
        fillerValue(company, 'Город'),
        formatPhone(company.phone),
        company.email,
        company.inn,
        company.agent?.username,
        company.last_contact_at ? formatDateTime(company.last_contact_at) : '',
        CHANNELS[company.last_contact_channel ?? '']?.label,
        company.next_task?.label,
        company.next_task?.start_time ? formatDateTime(company.next_task.start_time) : '',
        company.deal_count,
        Number(company.live_time_value) || 0,
        company.is_old ? 'Старый клиент' : 'Новый клиент',
        ...extra.map((f) => fillerValue(company, f.field)),
        formatDateTime(company.created_at),
    ];
}

// the ticked rows of this page
function exportSelected() {
    const rows = companies.value.data.filter((company) => selected.value.includes(company.id));
    if (!rows.length) return;
    const day = new Date().toISOString().slice(0, 10);
    downloadXlsx(`Компании ${day}`, exportHeader(), rows.map(exportLine));
    toast.show({ message: `Выгружено компаний: ${rows.length}`, type: 'success', timeout: 2500 });
}

// every company of this filter and order, 1000 a request (at most EXPORT_MAX)
const EXPORT_MAX = 20000;
const exporting = ref(false);
async function exportAll() {
    if (exporting.value) return;
    exporting.value = true;
    try {
        const rows: CompanyRow[] = [];
        for (let skip = 0; skip < EXPORT_MAX; skip += 1000) {
            const page: PaginatedResponse<CompanyRow> = await companiesService.find(listQuery(skip, 1000)).exec();
            rows.push(...(page.data ?? []));
            if (!page.data?.length || rows.length >= Number(page.count ?? 0)) break;
        }
        if (!rows.length) return;
        const day = new Date().toISOString().slice(0, 10);
        downloadXlsx(`Компании ${day}`, exportHeader(), rows.map(exportLine));
        toast.show({ message: `Выгружено компаний: ${rows.length}`, type: 'success', timeout: 2500 });
    } catch (error: any) {
        toast.show({ message: error?.message ?? 'Не удалось выгрузить', type: 'error', timeout: 4000 });
    } finally {
        exporting.value = false;
    }
}

// «Назначить менеджера» on the ticked companies; their contacts go along
const { staff, load: loadStaff } = useStaff();
const bulkResponsible = ref('');
const assigning = ref(false);
async function assignSelected() {
    const value = bulkResponsible.value;
    if (!value || !selected.value.length) return;
    const responsibleId = value === 'none' ? null : Number(value);
    const name = responsibleId ? staff.value.find((p) => p.id === responsibleId)?.username : null;
    assigning.value = true;
    const result = await promiseResult(
        companiesService.post('bulk', { action: 'assign', ids: selected.value, responsible_id: responsibleId, with_contacts: true }).exec(),
    );
    assigning.value = false;
    bulkResponsible.value = '';
    if (!result.ok) return toast.show({ message: result.error.message, type: 'error', timeout: 4000 });
    const { done, failed } = result.value as { done: number; failed: { id: number }[] };
    toast.show({
        message: (name ? `Назначено «${name}»: ${done}` : `Снят ответственный: ${done}`) + (failed?.length ? `, не удалось: ${failed.length}` : ''),
        type: failed?.length ? 'warning' : 'success',
        timeout: 3500,
    });
    selected.value = [];
    fetchCompanies();
}

function fetchTrash() {
    const query: Record<string, any> = {
        skip: (currentPage.value - 1) * perPage.value,
        limit: perPage.value,
    };
    const text = search.value.trim();
    if (text) query.q = text;
    runTrash(companiesService.get('trash', query).exec());
}

async function restore(company: DeletedCompany) {
    if (!confirm(`Восстановить компанию «${company.name}»?`)) return;
    const result = await promiseResult(
        runWithId(companiesService.patch(`${company.id}/restore`, {}).exec(), `restore-${company.id}`)
    );
    if (!result.ok) return toast.show({ message: result.error.message, type: 'error', timeout: 4000 });
    toast.show({ message: `Компания «${company.name}» восстановлена`, type: 'success', timeout: 3000 });
    fetchTrash();
}

// a new search, filter or view starts from the first page
function fromFirstPage() {
    if (currentPage.value !== 1) currentPage.value = 1;
    else fetchCompanies();
}

// ---------------------------------------------------------------- «Мои фильтры»
// what a saved set holds: only what is on (an empty set cannot be saved)
type CompaniesViewState = {
    quick?: Quick;
    q?: string;
    from?: string;
    to?: string;
    first?: boolean;
    sort?: Record<string, any>;
};
const QUICKS: Quick[] = ['all', 'mine', 'new', 'old', 'no_deals', 'quiet'];
const DEFAULT_SORT = {id: -1};

function savedViewState(): CompaniesViewState {
    const state: CompaniesViewState = {};
    if (quick.value !== 'all') state.quick = quick.value;
    const text = search.value.trim();
    if (text) state.q = text;
    if (withDealsAtPeriodStart.value) state.from = withDealsAtPeriodStart.value;
    if (withDealsAtPeriodEnd.value) state.to = withDealsAtPeriodEnd.value;
    if (firstInPeriod.value && hasPeriod.value) state.first = true;
    if (JSON.stringify(sortBy.value ?? {}) !== JSON.stringify(DEFAULT_SORT)) state.sort = {...sortBy.value};
    return state;
}

// while a set is put back the watchers stay quiet: the list then loads once
let applyingView = false;
let skipSearchReload = false;
async function applySavedView(payload: Record<string, unknown>) {
    const state = payload as CompaniesViewState;
    applyingView = true;
    showTrash.value = false;
    quick.value = QUICKS.includes(state.quick as Quick) ? (state.quick as Quick) : 'all';
    const text = typeof state.q === 'string' ? state.q : '';
    if (text !== search.value) {
        skipSearchReload = true;
        search.value = text;
    }
    withDealsAtPeriodStart.value = typeof state.from === 'string' ? state.from : undefined;
    withDealsAtPeriodEnd.value = typeof state.to === 'string' ? state.to : undefined;
    firstInPeriod.value = state.first === true ? true : undefined;
    sortBy.value = state.sort && typeof state.sort === 'object' ? {...state.sort} : {...DEFAULT_SORT};
    await nextTick();
    applyingView = false;
    fromFirstPage();
}

watch([currentPage, sortBy, perPage], () => { if (!applyingView) fetchCompanies(); });
watch([quick, firstInPeriod, withDealsAtPeriodEnd, withDealsAtPeriodStart, showTrash], () => { if (!applyingView) fromFirstPage(); });
// the ticks are of the rows on the screen: another page, filter or search starts without them
watch([currentPage, quick, search, perPage, showTrash], () => { selected.value = []; });
watch(showTrash, () => { previewId.value = null; });
watch(search, debounce(() => {
    if (skipSearchReload) {
        skipSearchReload = false;
        return;
    }
    fromFirstPage();
}, 400));
// the companies changed (a deal changes the numbers only: the list is not reloaded on every deal)
useLive((changes) => { if (liveTouches(changes, 'companies')) fetchCompanies(); }, 1000);

// the list opens with the user's default set of «Мои фильтры» (one small request before the first load)
const loadDefaultView = useDefaultSavedView('companies');
let mounted = false;
onMounted(async () => {
    mounted = true;
    runFillers(fillersService.find({target: 'company'}).exec());
    const view = await loadDefaultView();
    if (!mounted) return;
    if (view) applySavedView(view.payload);
    else fetchCompanies();
});
onUnmounted(() => { mounted = false; });
</script>

<style scoped>
/* a little less air between the columns than in the other lists: the seven working columns fit a 1440 px screen */
.companies-table :deep(th),
.companies-table :deep(td) {
    padding-left: 0.625rem;
    padding-right: 0.625rem;
}
</style>
