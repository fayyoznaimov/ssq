<template>
    <div class="flex flex-col gap-3">
        <!-- one row, as on «Компании»: the search, the filters, Excel, the columns, a new contact -->
        <div class="flex flex-wrap items-center gap-2" data-list-toolbar>
            <!-- the name, the phone (any format) or the e-mail, without choosing a field first -->
            <BaseInput
                v-model="search"
                icon="ph:magnifying-glass"
                placeholder="Имя, телефон, почта или компания"
                :classes="{ wrapper: 'min-w-0 flex-1 basis-56' }"
                data-list-search
            />
            <TairoPopover fixed size="lg">
                <BaseButton title="Фильтры: даты, этапы сделок, задачи, автор">
                    <Icon name="ph:funnel" />
                    <span v-if="filterCount" class="ms-1.5 size-2 rounded-full bg-primary-500" data-filters-on />
                </BaseButton>
                <template #content="{ close }">
                    <form class="flex w-full flex-col items-start gap-2 p-4" @submit.prevent="applyFilters(close)">
                        <div class="flex w-full gap-2">
                            <BaseInput v-model="filters.from" type="date" :label="filters.dateType === 'updated' ? 'Изменены: с' : 'Созданы: с'" :classes="{ wrapper: 'flex-1' }" />
                            <BaseInput v-model="filters.to" type="date" label="по" :classes="{ wrapper: 'flex-1' }" />
                        </div>
                        <div class="flex gap-4 text-sm">
                            <BaseRadio v-model="filters.dateType" value="created" name="contact-date" label="Созданы" />
                            <BaseRadio v-model="filters.dateType" value="updated" name="contact-date" label="Изменены" />
                        </div>
                        <BaseListbox
                            v-model="filters.stages"
                            :items="stages"
                            :properties="{ label: 'name', value: 'id' }"
                            multiple
                            :fixed="true"
                            placeholder="Все этапы сделок"
                            :multiple-label="(value: any[], prop: string) => (value.length ? `Этапы: ${value.map((v) => v[prop]).join(', ')}` : '')"
                            :classes="{ wrapper: 'w-full' }"
                            name="stages"
                        />
                        <BaseListbox
                            v-model="filters.tasks"
                            :items="taskTypes"
                            :properties="{ label: 'label', value: 'id' }"
                            multiple
                            :fixed="true"
                            placeholder="Задачи по сделкам"
                            :multiple-label="(value: any[], prop: string) => (value.length ? `Задачи: ${value.map((v) => v[prop]).join(', ')}` : '')"
                            :classes="{ wrapper: 'w-full' }"
                            name="tasks"
                        />
                        <BaseAutocomplete
                            v-model="filters.createdBy"
                            placeholder="Кем создан"
                            :fixed="true"
                            :items="staff"
                            :properties="{ label: 'username', value: 'id' }"
                            dropdown
                            clearable
                            :classes="{ wrapper: 'w-full' }"
                            :display-value="(user?: StaffPerson) => (user?.username ? `Создал: ${user.username}` : '')"
                            name="created_by"
                        />
                        <div class="mt-2 flex w-full gap-2">
                            <BaseButton type="submit" color="primary" class="flex-1">Применить</BaseButton>
                            <BaseButton type="button" :disabled="!filterCount" @click="resetFilters(close)">Сбросить</BaseButton>
                        </div>
                    </form>
                </template>
            </TairoPopover>
            <!-- «Мои фильтры»: the quick filter, the search, the filters and the order as a named set -->
            <SavedViews page="contacts" :current="savedViewState" @apply="applySavedView" />
            <BaseButton
                :loading="exporting"
                :disabled="exporting || !(contacts.count > 0)"
                title="Выгрузить в Excel все контакты этого отбора"
                data-export-all
                @click="exportAll"
            >
                <Icon name="ph:microsoft-excel-logo" class="size-4" />
                <span class="ms-1.5 hidden xl:inline">Excel</span>
            </BaseButton>
            <ColumnPicker
                v-if="tableRef"
                :model-value="tableRef.hiddenColumns"
                :columns="tableRef.pickerColumns"
                :can-reset="tableRef.hasDefaultHidden"
                @update:model-value="tableRef.setHidden($event)"
                @reset="tableRef.resetColumns()"
            />
            <Can I="create" a="Contact">
                <NuxtLink
                    :to="{ name: 'lists-contacts-id', params: { id: 'new' } }"
                    class="rounded-md border border-gray-300 dark:border-muted-600"
                >
                    <BaseButton color="primary">Новый контакт</BaseButton>
                </NuxtLink>
            </Can>
        </div>

        <!-- the quick filters with their numbers (GET /contacts/counters) -->
        <div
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
                {{ quick === 'all' && !search.trim() && !filterCount ? 'Всего' : 'Найдено' }}: {{ formatNumber(contacts.count ?? 0, 0, '0') }}
            </span>
        </div>

        <!-- what is ticked -->
        <div
            v-if="selected.length"
            class="flex flex-wrap items-center gap-2 rounded-md bg-primary-500/10 px-3 py-1.5 text-sm text-muted-700 dark:text-muted-100"
            data-bulk-bar
        >
            <span>Выбрано: {{ selected.length }}</span>
            <!-- «Назначить менеджера»: the ticked contacts get this «Ответственный» -->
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

        <div ref="listBox" class="contacts-table relative">
            <BaseTable
                id="contacts"
                ref="tableRef"
                v-model:sortBy="sortBy"
                v-model:selected="selected"
                :columns="columns"
                :data="contacts.data"
                :loading="contactsLoading"
                :row-click="openPreview"
                :active-id="previewId"
                class="flex-auto"
                max-height="max(20rem, calc(100vh - 17.5rem))"
                column-picker
                picker-outside
                bulk-actions
                sticky-first
            >
                <template #name="{ item }">
                    <span class="font-medium text-muted-800 dark:text-muted-100">{{ item.name || 'Без имени' }}</span>
                </template>
                <!-- the phone calls, the envelope writes a letter (its title is the address) -->
                <template #phone="{ item }">
                    <span class="flex items-center gap-2">
                        <a
                            v-if="item.phones?.[0]"
                            :href="telHref(item.phones[0])"
                            class="hover:text-primary-600"
                            title="Позвонить"
                        >{{ formatPhone(item.phones[0]) }}</a>
                        <NuxtLink
                            v-if="item.emails?.[0]"
                            :to="{ path: '/mails/new', query: { to: item.emails[0] } }"
                            class="inline-flex items-center gap-1 text-muted-400 hover:text-primary-600"
                            :title="`Написать письмо: ${item.emails[0]}`"
                            data-row-mail
                        >
                            <Icon name="ph:envelope-simple" class="size-4" />
                            <span v-if="!item.phones?.[0]" class="max-w-[150px] truncate">{{ item.emails[0] }}</span>
                        </NuxtLink>
                    </span>
                </template>
                <template #company="{ item }">
                    <NuxtLink
                        v-if="item.company?.id"
                        :to="{ name: 'lists-companies-id', params: { id: item.company.id } }"
                        class="block truncate hover:text-primary-600"
                        :style="{ maxWidth: `${caps.company}px` }"
                        :title="item.company.name"
                    >{{ item.company.name }}</NuxtLink>
                    <span v-else class="text-muted-300 dark:text-muted-500">—</span>
                </template>
                <template #agent="{ item }">
                    <span
                        v-if="item.agent"
                        class="block truncate"
                        :class="item.responsible_id ? '' : 'text-muted-400'"
                        :style="{ maxWidth: `${caps.agent}px` }"
                        :title="item.responsible_id ? 'Ответственный' : 'Ответственный не назначен: ведёт последнюю сделку'"
                    >{{ item.agent.username }}</span>
                    <span v-else class="text-muted-300 dark:text-muted-500">нет</span>
                </template>
                <template #last_contact_at="{ item }">
                    <span
                        v-if="item.last_contact_at"
                        class="flex items-center gap-1.5"
                        :class="isQuiet(item) ? 'text-warning-600 dark:text-warning-400' : ''"
                        :title="contactTitle(item)"
                    >
                        <Icon :name="CHANNELS[item.last_contact_channel ?? '']?.icon ?? 'ph:chat-circle'" class="size-4 shrink-0 opacity-70" />
                        {{ agoText(item.last_contact_at) }}
                        <Icon
                            :name="item.last_contact_outgoing ? 'ph:arrow-up-right' : 'ph:arrow-down-left'"
                            class="size-3 shrink-0 opacity-60"
                        />
                    </span>
                    <span v-else class="text-muted-300 dark:text-muted-500" title="С контактом ещё не было ни писем, ни сообщений, ни звонков">нет</span>
                </template>
                <template #deal_count="{ item }">
                    <span v-if="Number(item.deal_count) > 0" class="block text-end" data-deals>{{ item.deal_count }}</span>
                    <!-- an element, not nothing: for an empty slot the table shows its own cell -->
                    <span v-else data-deals-none />
                </template>
                <template #actions="{ item }">
                    <span class="flex items-center justify-end text-muted-300 group-hover:text-muted-600 dark:text-muted-500 dark:group-hover:text-muted-200" data-row-actions>
                        <a
                            v-if="whatsappLink(item.phones?.[0])"
                            :href="whatsappLink(item.phones?.[0])!"
                            target="_blank"
                            rel="noopener"
                            class="flex size-6 items-center justify-center rounded hover:bg-muted-100 hover:text-success-600 dark:hover:bg-muted-700"
                            title="Написать в WhatsApp"
                        ><Icon name="ph:whatsapp-logo" class="size-4" /></a>
                        <NuxtLink
                            :to="dealLink(item)"
                            class="flex size-6 items-center justify-center rounded hover:bg-muted-100 hover:text-primary-600 dark:hover:bg-muted-700"
                            title="Новая сделка с этим контактом"
                        ><Icon name="ph:handshake" class="size-4" /></NuxtLink>
                        <NuxtLink
                            :to="{ name: 'lists-contacts-id', params: { id: item.id } }"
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
                v-if="contacts.count / perPage > 1"
                v-model:current-page="currentPage"
                :item-per-page="perPage"
                :total-items="contacts.count"
                :max-links-displayed="10"
                shape="rounded"
            />
        </div>

        <ContactPreview :id="previewId" :agent-name="previewAgent" @close="previewId = null" />
    </div>
</template>

<script lang="ts" setup>
import { Can } from '@casl/vue';
import { onMounted, onUnmounted } from 'vue';
import { useElementSize } from '@vueuse/core';

import BaseTable from '~/components/common/BaseTable.vue';
import ColumnPicker from '~/components/common/ColumnPicker.vue';
import SavedViews, { useDefaultSavedView } from '~/components/common/SavedViews.vue';
import PerPageSelect from '~/components/common/PerPageSelect.vue';
import { type Column } from '~/components/common/types';
import { agoText, CHANNELS, daysBetween } from '~/components/company/companyList';
import { whatsappLink } from '~/components/company/cardLayout';
import ContactPreview from '~/components/company/ContactPreview.vue';
import BaseInput from '~/components/form/BaseInput.vue';
import BaseRadio from '~/components/form/BaseRadio.vue';
import TairoPopover from '~/components/tairo/TairoPopover.vue';
import { useAsync } from '~/composables/useAsync';
import { telHref } from '~/composables/usePageHead';
import { type StaffPerson, useStaff } from '~/composables/useStaff';
import { type PaginatedResponse } from '~/types/generics';
import type { Stage } from '~/types/stage';
import { UserRole } from '~/types/user';
import { formatDateTime, formatNumber, formatPhone } from '~/utils/format';
import { debounce } from '~/utils/search';
import { downloadXlsx } from '~/utils/xlsx';

definePageMeta({
    authRoute: true,
    layout: 'account',
    verbose: 'Контакты',
    subject: 'Contact',
});

useHead({
    title: 'Контакты',
});

/** A row of GET /contacts?role=ctr_agent. */
type ContactRow = {
    id: number;
    name: string;
    type: string;
    phones: string[];
    emails: string[];
    company: { id: number; name: string } | null;
    agent: { id: number; username: string } | null;
    responsible_id: number | null;
    deal_count: number;
    last_activity_at: string | null;
    last_contact_at: string | null;
    last_contact_channel: string | null;
    last_contact_outgoing: boolean | null;
    created_at: string;
};

type ContactCounters = {
    all: number;
    mine: number;
    no_company: number;
    no_deals: number;
    no_contact: number;
    no_contact_days: number;
};

type Quick = 'all' | 'mine' | 'no_company' | 'no_deals' | 'quiet';

// «Закрытые» sent tasks=closed, which the API does not know (400)
const taskTypes = [
    { id: 'no_task', label: 'Без задач' },
    { id: 'overdue', label: 'Просроченные' },
];

type Filters = {
    from: string;
    to: string;
    dateType: 'created' | 'updated';
    stages: Stage[];
    tasks: typeof taskTypes[number][];
    createdBy?: StaffPerson | null;
};

const route = useRoute();
const app = useAppConfig();
const toast = useToast();
const contactsService = useService('contacts', { auth: true });
const stageService = useService('stages', { auth: true });
const { staff, load: loadStaff } = useStaff();

const search = ref('');
const perPage = ref(app.pagination.defaultPageSize);
const currentPage = ref(route.query.page ? parseInt(route.query.page as string) : 1);
const sortBy = ref<Record<string, any>>({ id: -1 });
const quick = ref<Quick>('all');
const selected = ref<number[]>([]);
const previewId = ref<number | null>(null);
const tableRef = ref<InstanceType<typeof BaseTable> | null>(null);

// «Кем создан» from a link (?user_id=…&username=…: the employee's card)
const emptyFilters = (): Filters => ({ from: '', to: '', dateType: 'created', stages: [], tasks: [], createdBy: null });
const filters = reactive<Filters>({
    ...emptyFilters(),
    ...(route.query.user_id ? { createdBy: { id: Number(route.query.user_id), username: String(route.query.username ?? '') } } : {}),
});
const filterCount = computed(() =>
    [filters.from || filters.to, filters.stages.length, filters.tasks.length, filters.createdBy?.id].filter(Boolean).length,
);

const { run: runStages, data: stages } = useAsync<Stage[]>([]);
const { data: counters, run: runCounters } = useAsync<ContactCounters | null>(null);
const { data: contacts, run: runContacts, isLoading: contactsLoading } = useAsync<PaginatedResponse<ContactRow>>({
    data: [],
    count: 0,
    current_page: 0,
    last_page: 0,
    page_size: perPage.value,
});

const QUIET_DAYS = computed(() => counters.value?.no_contact_days ?? 30);
const isQuiet = (row: ContactRow) => !!row.last_contact_at && daysBetween(row.last_contact_at) >= QUIET_DAYS.value;

function contactTitle(row: ContactRow) {
    const channel = CHANNELS[row.last_contact_channel ?? '']?.label ?? 'контакт';
    return `Последний контакт: ${channel} ${row.last_contact_outgoing ? 'клиенту' : 'от клиента'}, ${formatDateTime(row.last_contact_at)}`;
}

const chips = computed(() => {
    const c = counters.value;
    const n = (value?: number) => (c ? value ?? 0 : null);
    return [
        { id: 'all' as Quick, label: 'Все', count: n(c?.all), title: 'Все контакты' },
        { id: 'mine' as Quick, label: 'Мои', count: n(c?.mine), title: 'Контакты, где вы ответственный' },
        { id: 'no_company' as Quick, label: 'Без компании', count: n(c?.no_company), title: 'Контакты без компании: из Telegram, WhatsApp, звонков' },
        { id: 'no_deals' as Quick, label: 'Без сделок', count: n(c?.no_deals), title: 'Ни одной сделки с контактом' },
        {
            id: 'quiet' as Quick,
            label: `Нет контакта ${QUIET_DAYS.value}+ дней`,
            count: n(c?.no_contact),
            title: `Ни писем, ни сообщений, ни звонков за последние ${QUIET_DAYS.value} дней`,
        },
    ];
});

// The seven working columns fit the box of a 1366 px screen (about 1050 px) with these caps of the long cells
// (the name, the company, the manager); a wider box gives its spare room to them, in steps of 10 px.
const listBox = ref<HTMLElement | null>(null);
const { width: boxWidth } = useElementSize(listBox);
const FIT = 1040;
const caps = computed(() => {
    // a phone shows cards, not columns: the company and the manager take the card's width
    if ((boxWidth.value || 0) < 768) return { name: 300, company: 240, agent: 200 };
    const spare = Math.floor(Math.max(0, (boxWidth.value || 0) - FIT) / 10) * 10;
    return {
        name: 165 + Math.min(135, Math.round(spare * 0.45)),
        company: 125 + Math.min(115, Math.round(spare * 0.35)),
        agent: 100 + Math.min(70, Math.round(spare * 0.2)),
    };
});

const columns = computed<Column[]>(() => [
    {
        label: 'Имя',
        name: 'name',
        resizable: true,
        sortable: true,
        maxWidth: caps.value.name,
        mobile: 'title',
        link: (row: ContactRow) => ({ name: 'lists-contacts-id', params: { id: row.id } }),
    },
    { label: 'Телефон', name: 'phone', resizable: true, sortable: true },
    { label: 'Компания', name: 'company', resizable: true, sortable: true, field: (row: ContactRow) => row.company?.name ?? '' },
    { label: 'Менеджер', name: 'agent', resizable: true, sortable: true, field: (row: ContactRow) => row.agent?.username ?? '' },
    { label: 'Посл. контакт', name: 'last_contact_at', resizable: true, mobile: 'hide' },
    { label: 'Сделки', name: 'deal_count', resizable: true, align: 'right', mobile: 'hide' },
    { label: 'Почта', name: 'email', resizable: true, sortable: true, defaultHidden: true, mobile: 'hide', field: (row: ContactRow) => row.emails?.[0] ?? '' },
    { label: 'Последнее касание', name: 'last_activity_at', dateFormat: 'DD.MM.YYYY, HH:mm', resizable: true, defaultHidden: true, mobile: 'hide' },
    { label: 'Дата создания', name: 'created_at', dateFormat: 'DD.MM.YYYY, HH:mm', resizable: true, sortable: true, defaultHidden: true, mobile: 'hide' },
    { label: '', name: 'actions', headerStyle: { width: '84px' } },
]);

// The search, the filters, the page and the sorting go in one request. Contacts only (role=ctr_agent).
function listQuery(skip: number, limit: number): Record<string, any> {
    const query: Record<string, any> = {
        skip,
        limit,
        sort: sortBy.value,
        role: UserRole.CtrAgent,
    };
    const text = search.value.trim();
    if (text) query.q = text;
    if (quick.value === 'mine') query.agent = 'me';
    if (quick.value === 'no_company') query.no_company = 'true';
    if (quick.value === 'no_deals') query.no_deals = 'true';
    if (quick.value === 'quiet') query.no_contact_days = QUIET_DAYS.value;
    if (filters.stages.length) query.stages = filters.stages.map((s) => s.id);
    if (filters.tasks.length) query.tasks = filters.tasks.map((t) => t.id);
    if (filters.createdBy?.id) query.created_by = filters.createdBy.id;
    if (filters.from || filters.to) {
        const [before, after] = filters.dateType === 'updated' ? ['updated_before', 'updated_after'] : ['created_before', 'created_after'];
        if (filters.from) query[after] = filters.from;
        // «по» is a whole day
        if (filters.to) query[before] = new Date(new Date(filters.to).getTime() + 86400000).toISOString().slice(0, 10);
    }
    return query;
}

function fetchContacts() {
    runContacts(contactsService.find(listQuery((currentPage.value - 1) * perPage.value, perPage.value)).exec());
    runCounters(contactsService.get('counters').exec());
}

function applyFilters(close?: () => void) {
    fromFirstPage();
    close?.();
}

function resetFilters(close?: () => void) {
    Object.assign(filters, emptyFilters());
    fromFirstPage();
    close?.();
}

const previewAgent = computed(() => contacts.value.data.find((row) => row.id === previewId.value)?.agent?.username ?? null);
function openPreview(row: ContactRow) {
    previewId.value = row.id;
}

function dealLink(row: ContactRow) {
    return {
        path: '/deals/new',
        query: { contact: row.id, ...(row.company?.id ? { company: row.company.id, company_name: row.company.name } : {}) },
    };
}

// ---------------------------------------------------------------- Excel
const EXPORT_HEADER = ['Имя', 'Телефон', 'Почта', 'Компания', 'Менеджер', 'Последний контакт', 'Канал', 'Сделок', 'Последнее касание', 'Дата создания'];
function exportLine(row: ContactRow) {
    return [
        row.name,
        (row.phones ?? []).map((p) => formatPhone(p)).join(', '),
        (row.emails ?? []).join(', '),
        row.company?.name ?? '',
        row.agent?.username ?? '',
        row.last_contact_at ? formatDateTime(row.last_contact_at) : '',
        CHANNELS[row.last_contact_channel ?? '']?.label ?? '',
        Number(row.deal_count) || 0,
        row.last_activity_at ? formatDateTime(row.last_activity_at) : '',
        row.created_at ? formatDateTime(row.created_at) : '',
    ];
}

function exportSelected() {
    const rows = contacts.value.data.filter((row) => selected.value.includes(row.id));
    if (!rows.length) return;
    const day = new Date().toISOString().slice(0, 10);
    downloadXlsx(`Контакты ${day}`, EXPORT_HEADER, rows.map(exportLine));
    toast.show({ message: `Выгружено контактов: ${rows.length}`, type: 'success', timeout: 2500 });
}

// every contact of this filter and order, 1000 a request (at most EXPORT_MAX)
const EXPORT_MAX = 20000;
const exporting = ref(false);
async function exportAll() {
    if (exporting.value) return;
    exporting.value = true;
    try {
        const rows: ContactRow[] = [];
        for (let skip = 0; skip < EXPORT_MAX; skip += 1000) {
            const page: PaginatedResponse<ContactRow> = await contactsService.find(listQuery(skip, 1000)).exec();
            rows.push(...(page.data ?? []));
            if (!page.data?.length || rows.length >= Number(page.count ?? 0)) break;
        }
        if (!rows.length) return;
        const day = new Date().toISOString().slice(0, 10);
        downloadXlsx(`Контакты ${day}`, EXPORT_HEADER, rows.map(exportLine));
        toast.show({ message: `Выгружено контактов: ${rows.length}`, type: 'success', timeout: 2500 });
    } catch (error: any) {
        toast.show({ message: error?.message ?? 'Не удалось выгрузить', type: 'error', timeout: 4000 });
    } finally {
        exporting.value = false;
    }
}

// ---------------------------------------------------------------- «Назначить менеджера»
const bulkResponsible = ref('');
const assigning = ref(false);
async function assignSelected() {
    const value = bulkResponsible.value;
    if (!value || !selected.value.length) return;
    const responsibleId = value === 'none' ? null : Number(value);
    const name = responsibleId ? staff.value.find((p) => p.id === responsibleId)?.username : null;
    assigning.value = true;
    const result = await promiseResult(
        contactsService.post('bulk', { action: 'assign', ids: selected.value, responsible_id: responsibleId }).exec(),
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
    fetchContacts();
}

// a new search, filter or view starts from the first page
function fromFirstPage() {
    if (currentPage.value !== 1) currentPage.value = 1;
    else fetchContacts();
}

// ---------------------------------------------------------------- «Мои фильтры»
// what a saved set holds: only what is on (an empty set cannot be saved)
type ContactsViewState = {
    quick?: Quick;
    q?: string;
    from?: string;
    to?: string;
    dateType?: 'created' | 'updated';
    stages?: { id: number; name: string }[];
    tasks?: string[];
    createdBy?: { id: number; username: string };
    sort?: Record<string, any>;
};
const QUICKS: Quick[] = ['all', 'mine', 'no_company', 'no_deals', 'quiet'];
const DEFAULT_SORT = { id: -1 };

function savedViewState(): ContactsViewState {
    const state: ContactsViewState = {};
    if (quick.value !== 'all') state.quick = quick.value;
    const text = search.value.trim();
    if (text) state.q = text;
    if (filters.from) state.from = filters.from;
    if (filters.to) state.to = filters.to;
    if ((filters.from || filters.to) && filters.dateType !== 'created') state.dateType = filters.dateType;
    if (filters.stages.length) state.stages = filters.stages.map((s) => ({ id: s.id, name: s.name }));
    if (filters.tasks.length) state.tasks = filters.tasks.map((t) => t.id);
    if (filters.createdBy?.id) state.createdBy = { id: filters.createdBy.id, username: filters.createdBy.username };
    if (JSON.stringify(sortBy.value ?? {}) !== JSON.stringify(DEFAULT_SORT)) state.sort = { ...sortBy.value };
    return state;
}

// while a set is put back the watchers stay quiet: the list then loads once
let applyingView = false;
let skipSearchReload = false;
async function applySavedView(payload: Record<string, unknown>) {
    const state = payload as ContactsViewState;
    applyingView = true;
    quick.value = QUICKS.includes(state.quick as Quick) ? (state.quick as Quick) : 'all';
    const text = typeof state.q === 'string' ? state.q : '';
    if (text !== search.value) {
        skipSearchReload = true;
        search.value = text;
    }
    Object.assign(filters, emptyFilters());
    if (typeof state.from === 'string') filters.from = state.from;
    if (typeof state.to === 'string') filters.to = state.to;
    if (state.dateType === 'updated') filters.dateType = 'updated';
    // the loaded stages (their names may have changed), else the saved ones
    if (Array.isArray(state.stages)) {
        filters.stages = state.stages
            .filter((s) => Number.isInteger(s?.id))
            .map((s) => stages.value.find((stage) => stage.id === s.id) ?? ({ id: s.id, name: s.name } as Stage));
    }
    if (Array.isArray(state.tasks)) filters.tasks = taskTypes.filter((t) => state.tasks!.includes(t.id));
    if (state.createdBy && Number.isInteger(state.createdBy.id)) {
        filters.createdBy = staff.value.find((p) => p.id === state.createdBy!.id) ?? { id: state.createdBy.id, username: state.createdBy.username } as StaffPerson;
    }
    sortBy.value = state.sort && typeof state.sort === 'object' ? { ...state.sort } : { ...DEFAULT_SORT };
    await nextTick();
    applyingView = false;
    fromFirstPage();
}

watch([currentPage, sortBy, perPage], () => { if (!applyingView) fetchContacts(); });
watch(quick, () => { if (!applyingView) fromFirstPage(); });
watch(search, debounce(() => {
    if (skipSearchReload) {
        skipSearchReload = false;
        return;
    }
    fromFirstPage();
}, 400));
// the ticks are of the rows on the screen: another page, filter or search starts without them
watch([currentPage, quick, search, perPage], () => { selected.value = []; });

// the list opens with the user's default set of «Мои фильтры», unless the address brings a filter of its own
// (?user_id=… from an employee's card); one small request before the first load
const loadDefaultView = useDefaultSavedView('contacts');
let mounted = false;
onMounted(async () => {
    mounted = true;
    const stagesLoaded = runStages(stageService.find().exec());
    loadStaff();
    if (route.query.user_id) return fetchContacts();
    const view = await loadDefaultView();
    if (!mounted) return;
    if (!view) return fetchContacts();
    if ((view.payload as ContactsViewState).stages?.length) await stagesLoaded;
    if (mounted) applySavedView(view.payload);
});
onUnmounted(() => { mounted = false; });
</script>

<style scoped>
/* a little less air between the columns, as on «Компании» */
.contacts-table :deep(th),
.contacts-table :deep(td) {
    padding-left: 0.625rem;
    padding-right: 0.625rem;
}
</style>
