<template>
    <div class="flex flex-col gap-4 px-4 lg:px-10 lg:h-[calc(100vh-6.4rem)]">
        <!-- the head of a saved contact: photo, name, company, how to reach them (phone, Telegram, WhatsApp);
             it folds to one slim line (remembered in this browser, cardLayout.ts) -->
        <BaseCard
            v-if="contact.id && headerCollapsed"
            class="shrink-0 flex items-center gap-3 px-4 py-1.5 min-w-0"
            data-card-header="collapsed"
        >
            <BaseAvatar
                :src="avatarSrc || undefined"
                :text="contact.username?.slice(0, 2)"
                size="xxs"
                class="shrink-0 bg-primary-400 text-white"
            />
            <span class="truncate text-sm font-semibold text-muted-800 dark:text-white">{{ contact.username }}</span>
            <span
                v-if="contact.company"
                class="hidden truncate text-xs text-muted-500 sm:inline dark:text-muted-400"
            >{{ contact.company.name }}</span>
            <a
                v-if="contact.phone"
                :href="`tel:${telOf(contact.phone)}`"
                class="ms-auto shrink-0 inline-flex items-center gap-1 text-xs text-primary-600 hover:underline dark:text-primary-300"
            >
                <Icon
                    name="ph:phone"
                    class="size-3.5"
                />{{ contact.phone }}
            </a>
            <CardHeaderToggle
                :collapsed="true"
                :class="contact.phone ? '' : 'ms-auto'"
                @toggle="toggleHeader(false)"
            />
        </BaseCard>
        <BaseCard
            v-else-if="contact.id"
            class="shrink-0 flex flex-col gap-2 p-4 lg:flex-row lg:items-center lg:justify-between"
            data-card-header="open"
        >
            <div class="flex items-start gap-3 min-w-0">
                <NuxtLink
                    to="/lists/contacts"
                    class="lg:hidden mt-0.5 shrink-0 text-muted-500 hover:text-primary-500"
                    title="К списку контактов"
                >
                    <Icon
                        name="ph:arrow-left"
                        class="size-5"
                    />
                </NuxtLink>
                <BaseAvatar
                    :src="avatarSrc || undefined"
                    :text="contact.username?.slice(0, 2)"
                    size="sm"
                    class="shrink-0 bg-primary-400 text-white"
                    data-contact-avatar
                />
                <div class="min-w-0 flex-1">
                    <h1 class="text-lg font-semibold text-muted-800 dark:text-white break-words">
                        {{ contact.username }}
                    </h1>
                    <p class="text-xs text-muted-500 dark:text-muted-400">
                        <NuxtLink
                            v-if="contact.company"
                            :to="`/lists/companies/${contact.company.id}`"
                            class="inline-flex items-center gap-1 hover:text-primary-500 hover:underline"
                        >
                            <Icon
                                name="ph:buildings"
                                class="size-3.5"
                            />{{ contact.company.name }}
                        </NuxtLink>
                        <template v-else>
                            Без компании
                        </template>
                    </p>
                </div>
                <CardHeaderToggle
                    class="lg:hidden"
                    :collapsed="false"
                    @toggle="toggleHeader(true)"
                />
            </div>
            <div class="flex flex-col gap-1 lg:items-end">
                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <a
                        v-if="contact.phone"
                        :href="`tel:${telOf(contact.phone)}`"
                        class="inline-flex items-center gap-1 text-primary-600 hover:underline dark:text-primary-300"
                    >
                        <Icon
                            name="ph:phone"
                            class="size-4"
                        />{{ contact.phone }}
                    </a>
                    <a
                        v-if="contact.email"
                        :href="`mailto:${contact.email}`"
                        class="inline-flex items-center gap-1 text-primary-600 hover:underline dark:text-primary-300 break-all"
                    >
                        <Icon
                            name="ph:envelope"
                            class="size-4"
                        />{{ contact.email }}
                    </a>
                    <CardHeaderToggle
                        class="hidden lg:flex"
                        :collapsed="false"
                        @toggle="toggleHeader(true)"
                    />
                </div>
                <MessengerLookup
                    :contact-id="contact.id"
                    :phone="contact.phone"
                    :telegram="telegramValue"
                    :whatsapp="!!contact.wa_id"
                    @found="onMessengerFound"
                />
            </div>
        </BaseCard>
        <!-- one column on a phone (the card, then the history); from lg a row: the card (a third), the fold button
             on the border, the history. Folded, the card is a rail of tab icons (only hidden: what was typed stays) -->
        <div
            class="grid grid-cols-12 gap-x-0 gap-y-6 lg:flex lg:flex-1 lg:min-h-0"
            :class="contact.id ? 'lg:gap-0' : 'lg:gap-8'"
        >
        <section
            class="col-span-12 rounded-md min-w-0 lg:h-full lg:w-1/3 lg:shrink-0 lg:overflow-y-auto lg:pe-2"
            :class="panelFolded ? 'lg:hidden' : ''"
            data-card-panel
        >
            <BaseTabs
                v-model="activeTab"
                :tabs="contactTabs"
            >
                <template #tab="{activeValue}">
                    <form
                        v-if="activeValue === 'general'"
                        class="flex flex-col gap-3"
                        novalidate
                        @submit.prevent="onSubmit"
                    >
                        <BaseInput
                            v-model="contact.username"
                            type="text"
                            label="Имя*"
                            name="name"
                            placeholder="пр.: Андрей"
                            icon="ph:buildings"
                            :loading="contactLoading"
                            required
                            :error="errors.username"
                            @input="(e: Event) => onChange('username', (e.target as HTMLInputElement).value)"
                        />
                        <!-- a contact from Telegram, WhatsApp or a call has no e-mail and no company: both optional -->
                        <BaseInput
                            v-model="contact.phone"
                            type="text"
                            label="Номер телефона"
                            name="phone"
                            placeholder="пр.: +998901200000"
                            icon="ph:phone"
                            :loading="contactLoading"
                            :error="errors.phone"
                            @input="(e: Event) => onChange('phone', (e.target as HTMLInputElement).value)"
                        />
                        <BaseInput
                            v-model="contact.email"
                            type="email"
                            label="Электронная почта"
                            name="email"
                            placeholder="пр.: andrei@example.com"
                            icon="ph:envelope"
                            :loading="contactLoading"
                            :error="errors.email"
                            @input="(e: Event) => onChange('email', (e.target as HTMLInputElement).value)"
                        />
                        <BaseAutocomplete
                            v-model="contact.company"
                            :items="companies.data"
                            :display-value="(company: Company) => company?.name"
                            :properties="{ value: 'id', label: 'name' }"
                            label="Компания"
                            placeholder="Без компании"
                            clearable
                            dropdown
                            name="company"
                            @input="onCompanyInput"
                        />
                        <p
                            v-if="contact.id && movedCompany"
                            class="-mt-2 text-xs text-muted-500 dark:text-muted-400"
                        >
                            {{ contact.company ? `Контакт перейдёт в «${contact.company.name}»` : "Контакт будет отвязан от компании" }}:
                            это попадёт в историю его сделок.
                        </p>
                        <!-- the values of the extra fields; an empty one is hidden until «Ещё поля» (only hidden: its
                             inputs stay in the form). The fields are set up in Настройки → Поля карточек. -->
                        <ul
                            class="flex flex-col gap-3"
                            data-fields
                        >
                            <li
                                v-for="(filler, idx) in contact.user_fillers"
                                v-show="fieldShown(valueKey(filler), filler.value, filler.filler?.is_required)"
                                class="flex items-end gap-2"
                            >
                                <input
                                    type="hidden"
                                    name="fillers"
                                    :value="filler.id"
                                >
                                <input
                                    type="hidden"
                                    :name="`fillers.${filler.id}.${idx}.tempId`"
                                    :value="filler.tempId"
                                >
                                <input
                                    v-if="filler.new"
                                    type="hidden"
                                    :name="`fillers.${filler.id}.${idx}.new`"
                                    value="new"
                                >
                                <BaseInput 
                                    :key="filler.tempId" 
                                    v-model="filler.value" 
                                    :classes="{wrapper: 'w-full', inputWrapper: 'flex gap-2'}" 
                                    :label="filler.filler.field" 
                                    :name="`fillers.${filler.id}.${idx}`"
                                    :required="filler.filler.is_required"
                                    :error="errors[filler.tempId]"
                                    @input="(e: Event) => { touchField(valueKey(filler)); onChange(filler.tempId, (e.target as HTMLInputElement).value) }"
                                >
                                    <template #action>
                                        <BaseButtonIcon
                                            rounded="md"
                                            @click="() => onAddtionalFillerValue(idx, filler)"
                                        >
                                            <Icon
                                                name="ph:plus"
                                                class="size-4"
                                            />
                                        </BaseButtonIcon>
                                    </template>
                                </BaseInput>
                            </li>
                        </ul>
                        <div
                            v-if="emptyFieldCount || isAdmin"
                            class="flex flex-wrap items-center justify-between gap-2"
                        >
                            <MoreFieldsToggle
                                :expanded="fieldsExpanded"
                                :count="emptyFieldCount"
                                @update:expanded="showEmptyFields"
                            />
                            <NuxtLink
                                v-if="isAdmin"
                                to="/settings/fields?target=user"
                                class="ms-auto inline-flex items-center gap-1 text-xs text-muted-500 underline-offset-2 hover:text-primary-500 hover:underline dark:text-muted-400"
                                data-fields-settings
                            >
                                <Icon
                                    name="ph:gear-six"
                                    class="size-3.5"
                                /> Настроить поля
                            </NuxtLink>
                        </div>
                        <!--  ACTIONS: «Сохранить» first; «Объединить» and «Удалить» apart, small, and they ask  -->
                        <div class="flex flex-col gap-2 mt-4 mb-4">
                            <Can
                                v-if="!contactLoading"
                                :I="contact.id ? 'update' : 'create'"
                                a="Contact"
                            >
                                <BaseButton
                                    color="primary"
                                    variant="solid"
                                    type="submit"
                                    :disabled="isLoadingMap.save"
                                    :loading="isLoadingMap.save"
                                >
                                    {{ contact.id ? "Сохранить" : "Добавить контакт" }}
                                </BaseButton>
                            </Can>
                            <div
                                v-if="contact.id"
                                class="mt-6 flex flex-wrap justify-end gap-2 border-t border-muted-200 pt-4 dark:border-muted-700"
                            >
                                <Can
                                    I="update"
                                    a="Contact"
                                >
                                    <BaseButton
                                        size="sm"
                                        variant="pastel"
                                        title="Тот же клиент записан дважды: присоединить второй контакт к этому"
                                        @click="mergeModal.open()"
                                    >
                                        <Icon
                                            name="ph:git-merge"
                                            class="size-4 me-1"
                                        /> Объединить контакты
                                    </BaseButton>
                                </Can>
                                <Can
                                    I="delete"
                                    a="Contact"
                                >
                                    <BaseButton
                                        size="sm"
                                        variant="pastel"
                                        color="danger"
                                        :loading="isLoadingMap.delete"
                                        :disabled="isLoadingMap.delete"
                                        @click="onDelete"
                                    >
                                        <Icon
                                            name="ph:trash"
                                            class="size-4 me-1"
                                        /> Удалить
                                    </BaseButton>
                                </Can>
                            </div>
                        </div>
                    </form>
                    <!--  every deal of the contact, with links  -->
                    <ContactDeals
                        v-if="activeValue === 'deals'"
                        :contact-id="contact.id"
                    />
                    <!--  who changed what in the contact's card and deals (the journal of changes)  -->
                    <CardHistory
                        v-if="activeValue === 'history' && contact.id"
                        scope="user"
                        :id="contact.id"
                    />
                </template>
            </BaseTabs>
        </section>
        <CardRail
            v-if="panelFolded"
            :tabs="contactTabs"
            :active="activeTab"
            @select="openTab"
        />
        <CardPanelToggle
            v-if="contact.id"
            :collapsed="panelFolded"
            @toggle="togglePanel()"
        />
        <!-- the history takes the height next to the card from lg (it was a box cut at 100% - 4rem), full width on a phone -->
        <section class="col-span-12 flex flex-col relative min-w-0 lg:flex-1 lg:h-full lg:min-h-0">
            <p
                v-if="eventsDenied"
                class="text-sm text-muted-500 dark:text-muted-400"
            >
                Нет доступа к истории этого контакта.
            </p>
            <EventsList 
                v-else
                v-model:filters="historyFilters"
                :events="events" 
                :events-loading="eventsLoading" 
                :intersected="onIntersect" 
                :start-observer="!!route.params.id"
            />
            <div class="shrink-0 mb-8 mt-3 space-y-2 lg:mb-2">
                <form
                    id="compose-form"
                    class="flex flex-wrap lg:flex-nowrap gap-2"
                    @submit.prevent="onEvent"
                >
                    <BaseListbox
                        v-model="messageType"
                        class="max-w-[10rem]"
                        name="message_type"
                        value="chat"
                        :items="messageTypes"
                        :properties="{ value: 'id', label: 'label' }"
                        size="md"
                        form="compose-form"
                    />
                    <EventSchedulerSingle
                        v-if="messageType.id === 'task'" 
                        v-model="task" 
                        :agent="currentUser" 
                        size="md" 
                        :initial-date="task.start" 
                    />
                </form>
                <QuickNote
                    v-if="messageType.id === 'note' && route.params.id !== 'new'"
                    target="users"
                    :id="Number(route.params.id)"
                    @saved="onNoteSaved"
                />
                <EmailReplyForm 
                    v-if="messageType.id === 'email'" 
                    :reply-options="[contact.email]"
                    :to="toEmail"
                />
                <BaseTextarea
                    v-if="messageType.id === 'tg' || messageType.id === 'task'"
                    ref="commentRef"
                    v-model="content"
                    :rows="3"
                    addon
                    placeholder="Сообщение"
                    resize
                    size="lg"
                    name="content"
                    required
                    minlength="3"
                    form="compose-form"
                >
                    <template #addon>
                        <BaseButton
                            size="sm"
                            type="submit"
                            form="compose-form"
                        >
                            <div>
                                Отправить
                            </div>
                        </BaseButton>
                        <label class="cursor-pointer">
                            <Icon
                                name="ph:paperclip"
                                size="20"
                            />
                            <input
                                type="file"
                                name="files"
                                class="hidden"
                                multiple
                                form="compose-form"
                            >
                        </label>
                    </template>
                </BaseTextarea>
            </div>
        </section>
        </div>
        <Confirmation
            id="DeleteContactConfirmation"
            title="Удалить контакт?"
            description=""
            :on-confirm="removeContact"
        />
        <MergeContactModal
            id="MergeContactModal"
            :contact="contact"
            @merged="onMerged"
        />
    </div>
</template>

<script lang="ts" setup>
import { Can } from "@casl/vue";

import type BaseTabs from "~/components/base/BaseTabs.vue";
import EventSchedulerSingle from "~/components/common/EventSchedulerSingle.vue";
import { confirmTaskPlan } from "~/components/task/taskPlan";
import ContactDeals from "~/components/company/ContactDeals.vue";
import CardHistory from "~/components/audit/CardHistory.vue";
import { phoneOrLocal } from "~/components/company/phone";
import CardHeaderToggle from "~/components/company/CardHeaderToggle.vue";
import CardPanelToggle from "~/components/company/CardPanelToggle.vue";
import CardRail from "~/components/company/CardRail.vue";
import { isTelegramField, useCardLayout, useEmptyFields } from "~/components/company/cardLayout";
import MessengerLookup, { type MessengerLookupResult } from "~/components/company/MessengerLookup.vue";
import MoreFieldsToggle from "~/components/company/MoreFieldsToggle.vue";
import { uploadUrl } from "~/utils/files";
import EventsList from "~/components/common/EventsList.vue";
import QuickNote from "~/components/common/QuickNote.vue";
import { type HistoryFilters, emptyHistoryFilters, historyQuery } from "~/components/history/history";
import Confirmation from "~/components/common/Confirmation.vue";
import MergeContactModal from "~/components/company/MergeContactModal.vue";
import { useRecordTitle } from "~/components/company/recordTitle";
import EmailReplyForm from "~/components/mail/EmailReplyForm.vue";
import { useAsync } from "~/composables/useAsync";
import { useValidation } from "~/composables/useValidation";
import { type DealEvent, DealEventType, type DealFile, type Task, type TaskType } from "~/types/deal";
import type { Filler, FillerValue } from "~/types/filler";
import { type Company, type Group,type User, UserRole } from "~/types/user";

definePageMeta({
    authRoute: true,
    layout: "no-min-height",
    verbose: "Контакт",
    verboseNew: "Новый контакт",
});

type TaskEventProps = {
    label: string;
    type_id: number;
    assign_to: {
        target: string,
        id: number;
    }
    link_to: {
        target: string;
        id: number;
    },
    start_time: string;
    end_time: string;
    allDay: boolean;
    group?: Group;
    agent?: User;
    type: TaskType;
}

let fakeId = -1;
let currentPage = 0;

const emailMessageType = {
    id: "email",
    label: "E-mail"
};

const tgMessageType = {
    id: "tg",
    label: "Телеграм"
};

const taskMessageType = {
    id: "task",
    label: "Задача"
};

// a note of the card, outside any deal: the first and the default (SCR2-4)
const noteMessageType = {
    id: "note",
    label: "Заметка"
};

const limit = 25;
const route = useRoute();
const toast = useToast("GlobalToast");
const companiesService = useService("companies", {auth: true});
const taskService = useService("tasks", {auth: true});
const userService = useService("users", {auth: true});
const fillersService = useService("fillers", {auth: true});
const telegramService = useService("telegram", {auth: true});
const eventsEnded = ref(false);
const activeTab = ref("general");
const contactTabs = computed(() => [
    { label: "Общее", value: "general" },
    ...(route.params.id !== "new" ? [{ label: "Сделки", value: "deals" }] : []),
    ...(route.params.id !== "new" ? [{ label: "История", value: "history" }] : []),
]);
const messageType = ref<typeof emailMessageType>(route.params.id !== "new" ? noteMessageType : taskMessageType);
const toEmail = ref("");
const commentRef = ref();
const content = ref("");
const { data: events, runAsync: runEventsAsync, isLoading: eventsLoading, reset: resetEvents } = useInfiniteQuery<
    {data: DealEvent[]; count: number; page_size: number; current_page: number; last_page: number;}
>({data: [], count: 0, page_size: 0, current_page: 0, last_page: 0});
const { data: fillers, run: runFillers, isLoading: fillersLoading } = useAsync<{user: Filler[]}>({ user: [] });
const { data: contact, run: runContact, isLoading: contactLoading } = useAsync<User>({ role: UserRole.CtrAgent });

const { data: companies, run: runCompanies } = useAsync<{data: Company[]}>({data: []});
const { runWithId, isLoadingMap } = useAsync();
const currentUser = useState<User>("user");

// As the API: a contact needs a name only. Contacts from Telegram, WhatsApp and calls have no company
// and no e-mail, and could not be saved at all. A phone is checked when it is filled; 9 digits are a
// local number (the API adds +998): phoneOrLocal.

const schema: Schema<string> = {
    username: [required("Обязательное поле")],
    email: [optional(validEmail("Неверный формат почты"))],
    phone: [optional(phoneOrLocal("Неверный номер телефона: нужен вид +998901200000"))],
};

// the company of the loaded contact: a change of it is a move (the history of the deals says so)
const loadedCompanyId = ref<number | null | undefined>(undefined);
const movedCompany = computed(() => loadedCompanyId.value !== undefined
    && (contact.value.company?.id ?? null) !== loadedCompanyId.value);
watch(() => contact.value.id, () => {
    if (contact.value.id && loadedCompanyId.value === undefined) loadedCompanyId.value = contact.value.company?.id ?? null;
});
const eventsDenied = ref(false);

const {onChange, validate, errors} = useValidation(schema);

// a new task is due tomorrow at 10:00, not the minute the page was opened (it went overdue at once)
const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
tomorrow.setHours(10, 0, 0, 0);
const start = tomorrow.toISOString();
const end = new Date(tomorrow);
end.setMinutes(end.getMinutes() + 30);
const endStr = end.toISOString();
const task = ref<Partial<Task>>({
    id: -1,
    label:  "",
    result: null,
    closed_at: "",
    start_time: start,
    start: start,
    end: endStr,
    end_time: endStr,
    created_at: new Date().toISOString(),
    allDay: false
});

function onAddtionalFillerValue(idx: number, filler: FillerValue) {
    let fillerValue = {...filler, id: filler.filler.id, value: "", new: true, tempId: Math.random().toString(32).slice(2)};
    contact.value.user_fillers.splice(idx + 1, 0, fillerValue);
    schema[fillerValue.tempId] = [required("Обязательное поле")];
    // a second value asked for with «+» is shown at once, though it is empty
    touchField(valueKey(fillerValue));
}

// ---------------------------------------------------------------- the layout of the card
// the left panel folded to a rail and the head folded to a line (this browser, every contact card)
const { panelCollapsed, headerCollapsed, togglePanel, toggleHeader } = useCardLayout("contact");
const panelFolded = computed(() => !!contact.value.id && panelCollapsed.value);
function openTab(value: string) {
    activeTab.value = value;
    togglePanel(false);
}
// tel: takes the digits and «+» only
const telOf = (phone: string) => String(phone).replace(/[^\d+]/g, "");
const isAdmin = computed(() => currentUser.value?.role === UserRole.Admin);

// empty extra fields («Телефон 2», «Почта 2» …) are hidden until «Ещё поля»; a filled, required or typed-in one stays
const { expanded: fieldsExpanded, isShown: fieldShown, emptyCount, touch: touchField } = useEmptyFields();
function showEmptyFields(open: boolean) {
    fieldsExpanded.value = open;
}
const valueKey = (filler: any) => String(filler.tempId ?? `v${filler.id}`);
const emptyFieldCount = computed(() => emptyCount((contact.value.user_fillers ?? []).map((f: any) => ({
    key: valueKey(f),
    value: f.value,
    required: f.filler?.is_required,
}))));

// ---------------------------------------------------------------- Telegram / WhatsApp of the number
const avatarSrc = computed(() => {
    const path = contact.value.avatar;
    if (!path) return "";
    return /^https?:\/\//.test(path) ? path : uploadUrl(path);
});
const telegramFillerId = computed(() => fillers.value.user?.find((f) => isTelegramField(f.field))?.id);
const telegramValue = computed(() => (contact.value.user_fillers ?? [])
    .find((uf: any) => uf.filler?.id === telegramFillerId.value && String(uf.value ?? "").trim())?.value ?? null);

/**
 * «Найти в Telegram и WhatsApp» found something: the API has put it on the contact (the photo; the «Telegram»
 * field when it was empty). The card takes the photo and the messenger ids, and the saved «Telegram» value
 * in place of its empty input (with its id, so «Сохранить» does not add it a second time); what is typed
 * in the form stays.
 */
async function onMessengerFound(result: MessengerLookupResult) {
    if (result.avatar) contact.value.avatar = result.avatar;
    if (!contact.value.id) return;
    const fresh = await promiseResult(userService.get<User>(String(contact.value.id)).exec());
    if (!fresh.ok) return;
    contact.value.avatar = fresh.value.avatar ?? contact.value.avatar;
    contact.value.wa_id = fresh.value.wa_id ?? contact.value.wa_id;
    contact.value.tg_id = fresh.value.tg_id ?? contact.value.tg_id;
    const fillerId = telegramFillerId.value;
    if (!fillerId) return;
    const list: any[] = contact.value.user_fillers ?? [];
    if (list.some((uf) => uf.filler?.id === fillerId && String(uf.value ?? "").trim())) return;
    const saved = (fresh.value.user_fillers ?? [])
        .filter((uf: any) => uf.filler?.id === fillerId && String(uf.value ?? "").trim())
        .map((uf: any) => ({ ...uf, new: false, tempId: Math.random().toString(32).slice(2) }));
    if (!saved.length) return;
    const at = list.findIndex((uf) => uf.filler?.id === fillerId);
    const rest = list.filter((uf) => uf.filler?.id !== fillerId);
    rest.splice(at < 0 ? rest.length : at, 0, ...saved);
    contact.value.user_fillers = rest;
}

const onCompanyInput = debounce((e: Event) => {
    const target = (e.target as HTMLInputElement);
    runCompanies(companiesService.find({name: target.value}).exec());
}, 300);

async function onSubmit(e: Event) {
    const { id, username, phone, email, role, permissions, company } = contact.value;
    const target = e.target as HTMLFormElement;
    const formData = new FormData(target);
    const fillerIds = formData.getAll("fillers");
    const fillersCreate = [];
    const fillers = [];
    const fieldsMap: Record<string, string> = {};

    for (let i = 0, len = fillerIds.length; i < len; i++) {
        const id = fillerIds[i];
        const value = formData.get(`fillers.${id}.${i}`) as string;
        const tempId = formData.get(`fillers.${id}.${i}.tempId`) as string;
        const isNew = formData.get(`fillers.${id}.${i}.new`);
        if (!value) continue;
        if (isNew) fillersCreate.push({ filler_id: Number(id), value });
        else fillers.push({ user_filler_id: Number(id), value });
        fieldsMap[tempId] = value;
    }

    const validationResult = validate({
        email,
        phone,
        username,
        ...fieldsMap,
    });

    if (!validationResult.valid) return;

    // no company: null detaches the contact from its company (not sent at all would keep it)
    let promise;
    if (id) promise = userService.patch(id, { username, phone, role, permissions, email, company_id: company?.id ?? null, fillers, fillers_create: fillersCreate }).exec();
    else promise = userService.create({ username, phone, email, role, permissions, company_id: company?.id ?? null, fillers: fillersCreate }).exec();

    const result = await promiseResult(runWithId(promise, "save"));
    if (!result.ok) return toast.show({ message: result.error.message, type: "error", timeout: 3000 });
    // stay in the card: a new contact opens as itself, a saved one is read again
    toast.show({ message: id ? "Сохранено" : "Контакт добавлен", type: "success", timeout: 2500 });
    if (!id) {
        const created = result.value as User;
        return navigateTo(created?.id ? `/lists/contacts/${created.id}` : "/lists/contacts", { replace: true });
    }
    await runContact(userService.get(String(id)).exec());
}

const deleteConfirmation = useModal("DeleteContactConfirmation");
const mergeModal = useModal("MergeContactModal");

async function onDelete() {
    // one click used to delete the client: say what goes with it, and ask (the dialog of the CRM)
    const deals = await promiseResult(userService.get(`${contact.value.id}/deals`).exec());
    const dealCount = deals.ok && Array.isArray(deals.value) ? deals.value.length : null;
    const dealsText = dealCount ? ` Сделок с ним: ${dealCount} — они останутся, без этого контакта.` : "";
    deleteConfirmation.open({
        description: `Контакт «${contact.value.username}» пропадёт из списков и поиска.${dealsText} Если это дубль, лучше «Объединить контакты».`,
    });
}

async function removeContact() {
    await runWithId(userService.remove(contact.value.id).exec(), "delete");
    toast.show({ message: "Контакт удалён", type: "success", timeout: 2500 });
    navigateTo("/lists/contacts");
}

/** The second contact of the client is merged into this one: the card and its history are read again. */
async function onMerged() {
    await runContact(userService.get(String(contact.value.id)).exec());
    const result = await promiseResult(
        userService.get(`${route.params.id as string}/events`, { sort: { id: -1 }, skip: 0, limit, ...historyQuery(historyFilters.value) }).exec()
    );
    if (result.ok) mergeNewestEvents(events.value.pages, (result.value as any).data, currentUser.value?.id);
}

useRecordTitle(
    computed(() => (route.params.id === "new" ? null : contact.value?.username)),
    route.params.id === "new" ? "Новый контакт" : "Контакт",
);

// «Всё / Переписка / Звонки / Задачи / Изменения» and the search above the feed: the feed again from its newest page
const historyFilters = ref<HistoryFilters>(emptyHistoryFilters());
let reloadPending = false;
function reloadEvents() {
    if (route.params.id === "new" || eventsDenied.value) return;
    if (eventsLoading.value) {
        reloadPending = true;
        return;
    }
    reloadPending = false;
    currentPage = 0;
    eventsEnded.value = false;
    resetEvents();
    onIntersect();
}
watch(historyFilters, reloadEvents, { deep: true });
watch(eventsLoading, (loading) => {
    if (!loading && reloadPending) reloadEvents();
});

async function fetchEvents() {
    const query: Record<string, any> = {
        sort: { 
            id: -1 
        }, 
        skip: currentPage * limit, 
        limit,
        ...historyQuery(historyFilters.value),
    };

    return await promiseResult(runEventsAsync(userService.get(`${route.params.id as string}/events`, query).exec()));
}

// live: new events of the contact and of its deals appear without reloading the page
useLive(async (changes) => {
    if (!liveTouches(changes, "events") || route.params.id === "new") return;
    const result = await promiseResult(
        userService.get(`${route.params.id as string}/events`, { sort: { id: -1 }, skip: 0, limit, ...historyQuery(historyFilters.value) }).exec()
    );
    if (result.ok) mergeNewestEvents(events.value.pages, (result.value as any).data, currentUser.value?.id);
});

async function onIntersect() {
    if (eventsEnded.value || eventsLoading.value) return;
    const result = await fetchEvents();
    if (!result.ok) {
        // no right to the contact's history: say so once instead of asking again on every scroll
        const status = (result.error as any)?.statusCode;
        if (status === 403 || status === 404) {
            eventsDenied.value = true;
            eventsEnded.value = true;
        }
        return;
    }
    if (result.value.current_page >= result.value.last_page || !result.value.data?.length) eventsEnded.value = true;
    currentPage++;
}

async function onEvent(e: Event) {
    const form = (e.target as HTMLFormElement);
    const formData = new FormData(form);
    const type = formData.get("message_type[id]");
    switch (type) {
        case "task": {
            onTask(formData);
        } break;
        case "tg": {
            onTgMessage(formData);
        } break;
        default:
            break;
    }

    if (commentRef.value) {
        content.value = "";
        commentRef.value.el.focus();
        form.reset();
    }

    if (messageType.value.id === "task") {
        messageType.value = messageTypes.value[0];
    }
}

function fileListToDealFiles(list: FormDataEntryValue[], cleanFormData: FormData): DealFile[] {
    const files: DealFile[] = [];
    for (const file of list) {
        if (!(file instanceof File) || file.size === 0 || file.name === "") continue;
        files.push({ path: "", url: URL.createObjectURL(file), uploaded_by: currentUser.value, name: file.name, id: -1 });
        cleanFormData.append("files", file, file.name);
    }
    return files;
}

function TgMessageEvent({user, message, target_user, files, formData}: {user: User, message: string, target_user: User, files: DealFile[], formData?: FormData}): DealEvent {
    const event: DealEvent = {
        type: DealEventType.NewTelegramMessage,
        after_state: {
            files,
            from_user_id: user.id,
            location: null,
            message,
            to_user_id: target_user.id,
            contact: null,
            outgoing: true,
            formData,
        },
        before_state: {
            data: null
        },
        originated_by: user,
        target_group: null,
        target_user: target_user,
        id: --fakeId,
        created_at: new Date().toISOString(),
    }; 

    return event;
}

async function onTgMessage(formData: FormData) {
    const content = formData.get("content");
    if (!content) return;
    const cleanFormData = new FormData();
    cleanFormData.append("message", content);
    const fileList = formData.getAll("files");
    const dealFiles = fileListToDealFiles(fileList, cleanFormData);
    const event = TgMessageEvent({
        user: currentUser.value,
        message: content as string,
        files: dealFiles,
        formData: cleanFormData,
        target_user: contact.value!
    });
    const latest = events.value.pages.length - 1;
    events.value.pages[latest].data.unshift(event);
    cleanFormData.append("to_user", String(contact.value?.id));
    cleanFormData.append("from_user", String(currentUser.value.id));
    const result = await promiseResult(runWithId(telegramService.post("/send-message", cleanFormData).exec(), "sendingMessage"));
    if (!result.ok) {
        toast.show({message: result.error.message, timeout: 3000, type: "error"});
        // remove optimistic event if there is a failure
        events.value.pages[latest].data = events.value.pages[latest].data.filter((item) => item.id !== event.id);
    }
}

async function onTask(formData: FormData) {
    const content = formData.get("content") as string;
    if (!content) return;
    const typeId = formData.get("type[id]");
    const assignTarget = formData.get("assignee[target]") as string;
    const assignId = formData.get("assignee[id]") as string;
    const assignName = formData.get("assignee[name]") as string;
    const assignUsername = formData.get("assignee[username]") as string;
    const startTime = formData.get("start") as string;
    const endTime = formData.get("end") as string;
    const allDay = formData.get("allDay") != null;
    let linkTarget = formData.get("linkable[type]") as string;

    if (linkTarget === "user") linkTarget = "ctr_agent";

    const values: TaskEventProps = {
        label: content,
        type_id: Number(typeId),
        link_to: {
            target: "ctr_agent",
            id: contact.value.id,
        },
        assign_to: {
            target: assignTarget,
            id: Number(assignId),
        },
        start_time: startTime,
        end_time: endTime,
        allDay: allDay,
        type: task.value.type || {name: "", id: -1},
    };

    if (assignTarget === "agent") {
        values.agent = {id: Number(assignId), username: assignUsername} as User;
    }
    if (assignTarget === "group") {
        values.group = {id: Number(assignId), name: assignName} as Group;
    }

    const event = NewTaskEvent(values);
    const latest = events.value.pages.length - 1;
    events.value.pages[latest].data.unshift(event);
    const result = await promiseResult(confirmTaskPlan((flags) => taskService.create({...values, ...flags}).exec()));

    if (!result.ok) {
        toast.show({message: result.error.message, timeout: 3000, type: "error"});
        events.value.pages[latest].data = events.value.pages[latest].data.filter((item) => item.id !== event.id);
    } else {
        events.value.pages[latest].data[0] = {...event, after_state: {...event.after_state, data: result.value }};
    }
    task.value = {};
}

function NewTaskEvent(task: TaskEventProps): DealEvent {
    const event: DealEvent = {
        type: DealEventType.NewTask,
        after_state: {
            data: {
                id: --fakeId,
                label: task.label,
                result: null,
                closed_at: "",
                start_time: task.start_time,
                end_time: task.end_time,
                start: task.start_time,
                end: task.end_time,
                created_at: new Date().toISOString(),
                company: null,
                ctr_agent: contact.value,
                agent: task.assign_to.target === "agent" ? task.agent! : null,
                group: task.assign_to.target === "group" ? task.group! : null,
                deal: null,
                allDay: task.allDay,
                created_by: currentUser.value,
                type: task.type,
            }
        },
        before_state: {
            data: null
        },
        originated_by: currentUser.value,
        target_group: null,
        target_user: null,
        id: --fakeId,
        created_at: new Date().toISOString(),
    };

    return event;
}

/** A saved note: at once in the feed (the live update brings it to the others). */
function onNoteSaved(event: DealEvent) {
    if (!events.value.pages.length) events.value.pages.push({ data: [], count: 0, page_size: limit, current_page: 1, last_page: 1 });
    const newest = events.value.pages[events.value.pages.length - 1];
    newest.data.unshift(event);
    newest.count = (newest.count ?? 0) + 1;
}

const messageTypes = computed(() => {
    let out = route.params.id !== "new" ? [noteMessageType, taskMessageType] : [taskMessageType];
    if (contact.value?.tg_id) out.push(tgMessageType);
    if (contact.value?.email) out.push(emailMessageType);

    return out;
});

watchEffect(() => {
    if (!messageType.value?.id && messageTypes.value.length) messageType.value = messageTypes.value[0];
});

watchEffect(() => {
    if (!toEmail.value && contact.value.email) toEmail.value = contact.value.email;
});

watch([fillers, contact], () => {
    for (const filler of fillers.value.user || []) {
        if (contact.value.user_fillers?.some((cf) => cf.filler.id === filler.id)) continue;
        if (!contact.value.user_fillers) contact.value.user_fillers = [];
        const fillerValue = {
            id: filler.id,
            value: "",
            filler,
            new: true,
            created_at: new Date().toISOString(),
            tempId: Math.random().toString(32).slice(2)
        };
        contact.value.user_fillers.push(fillerValue);
        if (filler.is_required) schema[fillerValue.tempId] = [required("Обязательное поле")];
    }
});

onMounted(() => {
    if (route.params.id !== "new") runContact(userService.get(route.params.id as string).exec());
    runFillers(fillersService.find({target: "user"}).exec());
    runCompanies(companiesService.find().exec());
});

</script>

<style scoped>

</style>
