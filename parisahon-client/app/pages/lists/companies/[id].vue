<template>
    <!-- the head of a saved company (who it is, who leads it, how to reach it, what is next) is the toolbar of the
         layout: usePageHead() below. Nothing of its own above the panel and the history: they start under the toolbar -->
    <div class="flex flex-col gap-4 px-4 lg:px-10 lg:h-[calc(100vh-6.4rem)]">
        <!-- no column gaps below lg: 11 gaps of 2rem were wider than a phone and pushed the card off the right edge.
             From lg a row: the form (a third), the fold button on the border, the history; the form folded to
             a rail of tab icons gives the history the width (remembered in this browser, cardLayout.ts) -->
        <div
            class="grid grid-cols-12 gap-x-0 gap-y-6 lg:flex lg:flex-1 lg:min-h-0"
            :class="isAdd ? 'lg:gap-8' : 'lg:gap-0'"
        >
            <!-- novalidate: the form checks itself (validate() in onSubmit: the toast names the fields, the
                 first wrong one gets the cursor); the browser's own check of `required` stopped the submit
                 before it and showed only its bubble. It scrolls by itself on a computer, so «Сохранить» is in
                 reach; on a phone a saved company shows the feed first (history and reply), the form below.
                 Folded it is only hidden (lg:hidden), so what was typed stays. -->
            <form
                ref="formRef"
                class="company-card col-span-12 rounded-md lg:h-full lg:w-1/3 lg:shrink-0 lg:overflow-y-auto lg:pe-2"
                :class="[isAdd ? '' : 'order-2 lg:order-none', panelFolded ? 'lg:hidden' : '']"
                data-card-panel
                novalidate
                @submit.prevent="onSubmit"
            >
            <BaseTabs
                v-model="activeTab"
                :tabs
            >
                <template #tab="{ activeValue }">
                    <!--  GENERAL  -->
                    <section
                        v-if="activeValue === 'general'"
                        class="card-fields"
                        data-card-fields
                    >
                        <!-- a new company starts from a photo; a saved one has it a click away -->
                        <CardRecognition
                            v-if="isAdd || showRecognition"
                            class="col-span-full"
                            :company-id="company.id"
                            @recognized="onRecognized"
                        />
                        <button
                            v-else
                            type="button"
                            class="col-span-full justify-self-start inline-flex items-center gap-1 text-xs text-muted-500 underline underline-offset-2 hover:text-primary-500 dark:text-muted-400"
                            @click="showRecognition = true"
                        >
                            <Icon
                                name="ph:camera"
                                class="size-4"
                            /> Обновить по фото карточки или визитки
                        </button>
                        <BaseInput
                            v-model="company.name"
                            :classes="{ wrapper: 'col-span-full' }"
                            type="text"
                            label="Название компании*"
                            name="name"
                            placeholder="пр.: Parisa"
                            icon="ph:buildings"
                            :loading="companyLoading"
                            required
                            :error="errors.name || recognitionWarning('name')"
                            @input="(e: Event) => onChange('name', (e.target as HTMLInputElement).value)"
                        />
                        <!-- the phone and the e-mail: side by side in a wide panel, one under the other in a narrow one -->
                        <div class="card-pair col-span-full">
                        <div class="min-w-0">
                        <BaseInput
                            v-model="company.phone"
                            type="text"
                            label="Номер телефона"
                            name="phone"
                            placeholder="пр.: +998901200000"
                            icon="ph:phone"
                            :loading="companyLoading"
                            :error="errors.phone || recognitionWarning('phone')"
                            @input="(e: Event) => onChange('phone', (e.target as HTMLInputElement).value)"
                        />
                        <p v-if="company.phone_from_contact" class="mt-1 text-xs text-muted-500">Телефон основного контакта ({{ company.phone_from_contact }}); сохранится как телефон компании.</p>
                        </div>
                        <div class="min-w-0">
                        <BaseInput
                            v-model="company.email"
                            type="email"
                            label="Электронная почта"
                            name="email"
                            placeholder="пр.: jane@doe.com"
                            icon="ph:envelope"
                            :loading="companyLoading"
                            :error="errors.email || recognitionWarning('email')"
                            @input="(e: Event) => onChange('email', (e.target as HTMLInputElement).value)"
                        />
                        <p v-if="company.email_from_contact" class="mt-1 text-xs text-muted-500">Почта основного контакта ({{ company.email_from_contact }}); сохранится как почта компании.</p>
                        </div>
                        </div>
                        <!-- mounted with the loaded company: it asks only when a field is changed -->
                        <SimilarClients
                            v-if="isAdd || company.id"
                            class="col-span-full"
                            :name="company.name"
                            :phone="company.phone"
                            :email="company.email"
                            :inn="company.inn"
                            :exclude-company-id="isAdd ? null : Number(route.params.id)"
                        />
                        <!-- the values of the extra fields as a plain form; an empty one is hidden until «Ещё поля»
                             (a filled or required one always shows). The fields themselves are set up by the admin
                             in Настройки → Поля карточек. -->
                        <ul
                            v-if="company.fillers?.length"
                            class="card-fields col-span-full"
                            data-fields
                        >
                            <li
                                v-for="(filler, idx) in company.fillers"
                                v-show="fieldShown(fillerKey(filler), filler.value, filler.is_required)"
                                :key="filler.id"
                                class="flex items-end gap-2"
                            >
                                <BaseInput
                                    v-model="filler.value"
                                    :classes="{
                                        wrapper: 'w-full',
                                        inputWrapper: 'flex gap-2',
                                    }"
                                    :label="filler.field + (filler.is_required ? '*' : '')"
                                    :name="`fillers.${filler.id}.${idx}`"
                                    :required="filler.is_required"
                                    :error="errors[fillerKey(filler)]"
                                    @input="(e: Event) => { touchField(fillerKey(filler)); onChange(fillerKey(filler), (e.target as HTMLInputElement).value) }"
                                />
                            </li>
                        </ul>
                        <div
                            v-if="emptyFieldCount || isAdmin"
                            class="col-span-full flex flex-wrap items-center justify-between gap-2"
                        >
                            <MoreFieldsToggle
                                :expanded="fieldsExpanded"
                                :count="emptyFieldCount"
                                @update:expanded="showEmptyFields"
                            />
                            <NuxtLink
                                v-if="isAdmin"
                                to="/settings/fields?target=company"
                                class="ms-auto inline-flex items-center gap-1 text-xs text-muted-500 underline-offset-2 hover:text-primary-500 hover:underline dark:text-muted-400"
                                data-fields-settings
                            >
                                <Icon
                                    name="ph:gear-six"
                                    class="size-3.5"
                                /> Настроить поля
                            </NuxtLink>
                        </div>
                        <div class="col-span-full">
                            <BaseCheckbox
                                v-model="company.is_old"
                                rounded="sm"
                                label="Старый клиент"
                                name="is_old"
                            />
                        </div>
                        <!-- who leads the client: the lists, «Мои» and the rights go by it -->
                        <div class="col-span-full flex flex-col gap-2" data-card-responsible>
                            <ResponsibleSelect
                                v-model="responsibleId"
                                :current-name="(company as any).responsible?.username"
                                @update:model-value="responsibleTouched = true"
                            />
                            <BaseCheckbox
                                v-if="!isAdd && responsibleTouched && (company.users?.length ?? 0) > 0"
                                v-model="responsibleWithContacts"
                                rounded="sm"
                                label="Передать и контакты компании"
                                name="responsible_with_contacts"
                            />
                        </div>
                    </section>
                    <!--  REQUISITES: a tab of their own, optional; later they come from the 1С accounting -->
                    <section
                        v-if="activeValue === 'requisites'"
                        class="card-fields"
                    >
                        <p class="col-span-full text-xs text-muted-500">
                            Реквизиты юрлица ({{ requisitesSummary }}). Необязательные поля; планируется заполнять их из 1С-бухгалтерии.
                            Распознавание карточки предприятия на вкладке «Общее» заполняет их тоже.
                        </p>
                        <BaseInput
                            v-for="field in requisiteFields"
                            :key="field.key"
                            v-model="company[field.key]"
                            type="text"
                            :label="field.label"
                            :name="field.key"
                            :placeholder="field.placeholder"
                            :icon="field.icon"
                            :inputmode="field.digits ? 'numeric' : undefined"
                            :loading="companyLoading"
                            :error="recognitionWarning(field.key)"
                        />
                    </section>
                    <!--  CONTACTS  -->
                    <section v-if="activeValue === 'contacts'">
                        <CtrAgentForm />
                    </section>
                    <!--  DEALS: its own and its contacts'  -->
                    <CompanyDeals
                        v-if="activeValue === 'deals'"
                        :company-id="company.id"
                    />
                    <!--  HISTORY: who changed what in the company and its deals (the journal of changes)  -->
                    <CardHistory
                        v-if="activeValue === 'history' && company.id"
                        scope="company"
                        :id="company.id"
                    />
                    <!--  Files, Reconrdings  -->
                    <CompanySources
                        :list="activeTab"
                        :company="company"
                        :company-loading="companyLoading"
                    />
                </template>
            </BaseTabs>

            <!--  ACTIONS: «Сохранить» always in view (it sticks to the bottom of the panel while the form scrolls);
                  «Удалить» apart at the very end, small, and it asks  -->
            <Can
                v-if="!companyLoading"
                :I="company.id ? 'update' : 'create'"
                a="Company"
            >
                <!-- the colour of the page under it (the layout): the fields scroll behind the button -->
                <div class="sticky bottom-0 z-10 mt-6 flex bg-muted-100 py-2 dark:bg-muted-900" data-card-save>
                    <BaseButton
                        class="w-full"
                        color="primary"
                        variant="solid"
                        type="submit"
                        :disabled="isLoadingMap.save"
                        :loading="isLoadingMap.save"
                    >
                        {{ isAdd ? "Добавить компанию" : "Сохранить компанию" }}
                    </BaseButton>
                </div>
            </Can>
            <div class="flex flex-col gap-2 mb-4">
                <Can
                    I="delete"
                    a="Company"
                >
                    <div
                        v-if="company.id"
                        class="mt-4 flex justify-end border-t border-muted-200 pt-4 dark:border-muted-700"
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
                            /> Удалить компанию
                        </BaseButton>
                    </div>
                </Can>
            </div>
            </form>
            <CardRail
                v-if="panelFolded"
                :tabs="tabs"
                :active="activeTab"
                @select="openTab"
            />
            <CardPanelToggle
                v-if="!isAdd"
                :collapsed="panelFolded"
                @toggle="togglePanel()"
            />
            <CompanyFeed
                :company="company"
                class="lg:flex-1"
                :class="isAdd ? '' : 'order-1 lg:order-none'"
            />
        </div>
        <!-- «Задача» of the head: the task window with this company chosen -->
        <TaskModal v-if="!isAdd" id="CompanyCardTaskModal" @save="loadCompany" />
        <Confirmation
            id="DeleteCompanyConfirmation"
            title="Удалить компанию?"
            description=""
            :on-confirm="removeCompany"
        />
    </div>
</template>

<script lang="ts" setup>
import SimilarClients from '~/components/company/SimilarClients.vue';
import { Can } from "@casl/vue";

import Confirmation from "~/components/common/Confirmation.vue";
import { useRecordTitle } from "~/components/company/recordTitle";

import CardRecognition, { type RecognitionResult } from "~/components/company/CardRecognition.vue";
import CompanyDeals from "~/components/company/CompanyDeals.vue";
import CompanyFeed from "~/components/company/CompanyFeed.vue";
import CardHistory from "~/components/audit/CardHistory.vue";
import CardPanelToggle from "~/components/company/CardPanelToggle.vue";
import CardRail from "~/components/company/CardRail.vue";
import { useCardLayout, useEmptyFields } from "~/components/company/cardLayout";
import MoreFieldsToggle from "~/components/company/MoreFieldsToggle.vue";
import CompanySources from "~/components/company/CompanySources.vue";
import CtrAgentForm from "~/components/company/CtrAgentForm.vue";
import TaskModal from "~/components/task/TaskModal.vue";
import BaseCheckbox from "~/components/form/BaseCheckbox.vue";
import ResponsibleSelect from "~/components/common/ResponsibleSelect.vue";
import { useAsync } from "~/composables/useAsync";
import { type PageHeadLink, telHref, usePageHead } from "~/composables/usePageHead";
import { useValidation } from "~/composables/useValidation";
import type { FillersCreate } from "~/types/filler";
import { type Company, type User,UserRole } from "~/types/user";
import { invalidFieldsMessage, revealFirstError } from "~/utils/formErrors";
import {
    minLength,
    optional,
    required,
    type Schema,
    validEmail,
} from "~/utils/validation";
import { phoneOrLocal } from "~/components/company/phone";

const route = useRoute();

// CtrAgents store
const ctrAgentsStore = useCtrAgentsStore();
const { addCtrAgent, applyCtrAgents, getCtrAgentsDTO, $reset } = ctrAgentsStore;

// Fillers store
const fillersStore = useFillersStore();
const { fetchFillers } = fillersStore;
const { fillers } = storeToRefs(fillersStore);

const isAdd = route.params.id === "new";

const toast = useToast("GlobalToast");
const companiesService = useService("companies", { auth: true });
const userService = useService("users", { auth: true });
const fillersService = useService("fillers", { auth: true });

const activeTab = ref("general");
const showRecognition = ref(false);
const deleteConfirmation = useModal("DeleteCompanyConfirmation");

const {
    data: company,
    run: runCompany,
    isLoading: companyLoading,
} = useAsync<Company>({});

const { runWithId, isLoadingMap } = useAsync();

// A name of 3+ characters (as the API wants) and a valid phone; the e-mail is checked only when filled.
// Required extra fields are added by applyCompanyFillers().
const schema: Schema<string> = {
    name: [required("Обязательное поле"), minLength(2, "Не короче 3 символов")],
    // optional, as in the API: a company from a Telegram chat may have no phone and must still be
    // saved; 9 digits are a local number (stored as +998…)
    phone: [optional(phoneOrLocal("Неверный номер: нужен формат +998901200000"))],
    email: [optional(validEmail("Неверный формат почты"))],
};

const { onChange, validate, errors } = useValidation(schema);

const formRef = ref<HTMLFormElement>();
// the key of an extra field in the schema and in `errors`
const fillerKey = (filler: { id: number }) => `filler-${filler.id}`;

// the left panel folded to a rail (this browser, every company card); a new company is always shown whole
const { panelCollapsed, togglePanel } = useCardLayout("company");
const panelFolded = computed(() => !isAdd && panelCollapsed.value);
function openTab(value: string) {
    activeTab.value = value;
    togglePanel(false);
}

// empty extra fields are hidden until «Ещё поля» (a filled, required or just typed-in one stays)
const { expanded: fieldsExpanded, isShown: fieldShown, emptyCount, touch: touchField } = useEmptyFields();
function showEmptyFields(open: boolean) {
    fieldsExpanded.value = open;
}
const emptyFieldCount = computed(() => emptyCount((company.value.fillers ?? []).map((f: any) => ({
    key: fillerKey(f),
    value: f.value,
    required: f.is_required,
}))));

// «Ответственный» of the card: sent only when changed; «Передать и контакты компании» is on by default
const responsibleId = ref<number | null>(null);
const responsibleTouched = ref(false);
const responsibleWithContacts = ref(true);
function applyResponsible() {
    responsibleId.value = (company.value as any).responsible?.id ?? null;
    responsibleTouched.value = false;
    responsibleWithContacts.value = true;
}

const companyFillersDTO = computed(() => {
    return (company.value.fillers ?? []).filter((f) => String(f.value ?? "").trim());
});

// ---------------------------------------------------------------- requisites + card recognition
type RequisiteKey = "inn" | "legal_address" | "bank_account" | "bank_name" | "mfo" | "oked" | "director";
const requisiteFields: { key: RequisiteKey; label: string; placeholder: string; icon: string; digits?: boolean }[] = [
    { key: "inn", label: "ИНН", placeholder: "пр.: 305123456", icon: "ph:identification-card", digits: true },
    { key: "legal_address", label: "Юридический адрес", placeholder: "пр.: г. Ташкент, ул. …", icon: "ph:map-pin" },
    { key: "bank_account", label: "Расчётный счёт", placeholder: "20 цифр", icon: "ph:bank", digits: true },
    { key: "bank_name", label: "Банк", placeholder: "пр.: АКБ …", icon: "ph:bank" },
    { key: "mfo", label: "МФО", placeholder: "5 цифр", icon: "ph:hash", digits: true },
    { key: "oked", label: "ОКЭД", placeholder: "5 цифр", icon: "ph:hash", digits: true },
    { key: "director", label: "Директор", placeholder: "ФИО", icon: "ph:user" },
];

const requisitesFilled = computed(() => requisiteFields.filter((f) => String((company.value as any)?.[f.key] ?? "").trim()).length);
const requisitesSummary = computed(() => requisitesFilled.value ? `заполнено ${requisitesFilled.value} из ${requisiteFields.length}` : "не заполнены");

/** Warnings of the last recognition, by form field name ("inn", "email", …). */
const recognitionWarnings = ref<Record<string, string>>({});
function recognitionWarning(key: string) {
    return recognitionWarnings.value[key] || undefined;
}

/**
 * Fill the form from a recognized card. Only empty fields are filled, so an
 * existing company is never overwritten silently; the user saves explicitly.
 */
function onRecognized(data: RecognitionResult, done: (filled: number, skipped: number) => void) {
    let filled = 0;
    let skipped = 0;
    const target = company.value as Record<string, any>;
    for (const [key, value] of Object.entries(data.company)) {
        if (!value) continue;
        if (target[key]) {
            if (String(target[key]).trim() !== value) skipped++;
            continue;
        }
        target[key] = value;
        filled++;
        if (key === "name" || key === "phone") onChange(key, value);
    }
    // A business card of a person carries only that person's phone and email: without the
    // organisation's own ones they become the company's general contacts too, so the card
    // is not left without a phone (the contact keeps them as well).
    const first = data.contacts.find((p) => p.phone || p.email);
    for (const key of ["phone", "email"] as const) {
        if (!target[key] && first?.[key]) {
            target[key] = first[key];
            filled++;
            if (key === "phone") onChange(key, first[key]!);
        }
    }

    // People from the card become contacts of the company
    const positionFiller = fillers.value.user?.find((f) => f.field.trim().toLowerCase() === "должность");
    for (const person of data.contacts) {
        if (!person.full_name) continue;
        const same = ctrAgentsStore.ctrAgents.find(
            (a) => (person.email && a.email === person.email) || (person.phone && a.phone === person.phone),
        );
        if (same) continue;
        let agent = ctrAgentsStore.ctrAgents.find((a) => !a.id && !a.username && !a.email && !a.phone);
        if (!agent) {
            addCtrAgent();
            agent = ctrAgentsStore.ctrAgents[ctrAgentsStore.ctrAgents.length - 1];
        }
        agent.username = person.full_name;
        agent.email = person.email ?? undefined;
        agent.phone = person.phone ?? undefined;
        if (person.position && positionFiller) {
            const f = agent.fillers.find((x) => x.id === positionFiller.id);
            if (f) f.value = person.position;
        }
        filled++;
    }

    recognitionWarnings.value = {};
    for (const w of data.warnings) {
        const m = /^company\.(\w+)$/.exec(w.field);
        if (m) recognitionWarnings.value[m[1]] = w.message;
    }
    done(filled, skipped);
}

async function onSubmit() {
    const { id, name, phone, email, is_old = false } = company.value;
    // Requisites: empty strings are sent as "" and stored as NULL by the API
    const requisites = Object.fromEntries(
        requisiteFields.map((f) => [f.key, (company.value[f.key] ?? "").toString().trim()])
    );

    // Extra fields: a value the company already has is changed by its id (value_id),
    // a field without a value yet is created; empty ones are not sent
    const filled = companyFillersDTO.value.map((f: any) => ({ ...f, value: String(f.value).trim() }));
    const fillersCreate: FillersCreate[] = filled
        .filter((f) => !f.value_id)
        .map((f) => ({ filler_id: f.id, value: f.value }));
    const fillersUpdate = filled
        .filter((f) => f.value_id)
        .map((f) => ({ id: f.value_id, value: f.value }));
    // a value removed from the form is sent as "": the API deletes it (it used to stay)
    const fillersCleared = (company.value.fillers ?? [])
        .filter((f: any) => f.value_id && !String(f.value ?? "").trim())
        .map((f: any) => ({ id: f.value_id, value: "" }));

    const fieldsMap: Record<string, string> = {};
    for (const f of company.value.fillers ?? []) fieldsMap[fillerKey(f)] = String(f.value ?? "").trim();

    const validationResult = validate({
        name: (name ?? "").trim(),
        phone,
        email,
        ...fieldsMap,
    });

    if (!validationResult.valid) {
        // the fields are on the "Общее" tab: open it and show the first wrong one
        activeTab.value = "general";
        const labels: Record<string, string> = {
            name: "Название компании",
            phone: "Номер телефона",
            email: "Электронная почта",
        };
        for (const f of company.value.fillers ?? []) labels[fillerKey(f)] = (f as any).field;
        toast.show({
            message: invalidFieldsMessage(validationResult.errors, labels),
            type: "error",
            timeout: 5000,
        });
        revealFirstError(formRef.value);
        return;
    }

    let promise;
    if (id)
        promise = companiesService
            .patch(id, {
                name,
                phone,
                email,
                is_old,
                ...requisites,
                fillers: [...fillersUpdate, ...fillersCleared],
                fillers_create: fillersCreate,
                users: getCtrAgentsDTO(),
                // contacts taken off with the trash button: detached from the company
                removed_user_ids: ctrAgentsStore.removedIds,
                primary_contact_id: ctrAgentsStore.primaryContactId ?? null,
                // «Ответственный» only when changed (and whether the contacts go along)
                ...(responsibleTouched.value
                    ? { responsible_id: responsibleId.value, responsible_with_contacts: responsibleWithContacts.value }
                    : {}),
            })
            .exec();
    else
        promise = companiesService
            .create({
                name,
                phone,
                email,
                ...requisites,
                fillers: fillersCreate,
                is_old,
                users: getCtrAgentsDTO(),
                responsible_id: responsibleId.value,
            })
            .exec();

    const result = await promiseResult(runWithId(promise, "save"));

    if (!result.ok) {
        // Handle if ctr_agents is not an added
        if (result.error.message.includes("ctr_agents must be an array")) {
            activeTab.value = "contacts";

            return toast.show({
                message: "Добавьте хотя бы одного контакта",
                type: "error",
                timeout: 3000,
            });
        }

        // Handle other errors
        return toast.show({
            message: result.error.message,
            type: "error",
            timeout: 3000,
        });
    }
    // stay in the card: a new company opens as itself, a saved one is read again (new contacts get ids)
    toast.show({ message: isAdd ? "Компания добавлена" : "Сохранено", type: "success", timeout: 2500 });
    if (isAdd) {
        const created = result.value as Company;
        return navigateTo(created?.id ? `/lists/companies/${created.id}` : "/lists/companies", { replace: true });
    }
    await loadCompany();
}

async function onDelete() {
    // one click used to delete the client: say what goes with it, and ask (the dialog of the CRM)
    const deals = await promiseResult(companiesService.get(`${company.value.id}/deals`).exec());
    const dealCount = deals.ok && Array.isArray(deals.value) ? deals.value.length : null;
    const contactCount = company.value.users?.length ?? 0;
    const parts = [
        `контактов: ${contactCount}`,
        dealCount === null ? null : `сделок: ${dealCount}`,
    ].filter(Boolean).join(", ");
    deleteConfirmation.open({
        description: `Компания «${company.value.name}» (${parts}) пропадёт из списков вместе со своими контактами; её сделки и история останутся. Вернуть её вместе с контактами сможет администратор или руководитель: Компании → Удалённые.`,
    });
}

async function removeCompany() {
    await runWithId(companiesService.remove(company.value.id).exec(), "delete");
    toast.show({ message: "Компания удалена", type: "success", timeout: 2500 });
    navigateTo("/lists/companies");
}

// ---------------------------------------------------------------- the head of the card: the toolbar of the layout
type CardSummary = {
    deal_count: number;
    open_deal_count: number;
    agent: { id: number; username: string } | null;
    last_activity_at: string | null;
    next_task: { id: number; label: string; start_time: string | null } | null;
};
const summary = computed(() => (company.value as any).summary as CardSummary | undefined);
const shortDate = (value: string | null | undefined) => value
    ? new Date(value).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";
const headline = computed(() => {
    const s = summary.value;
    const parts = [company.value.is_old ? "Старый клиент" : "Новый клиент"];
    if (s?.agent) parts.push(`ведёт ${s.agent.username}`);
    if (s) parts.push(s.deal_count ? `сделок открыто ${s.open_deal_count} из ${s.deal_count}` : "сделок нет");
    if (s?.last_activity_at) parts.push(`последняя активность ${shortDate(s.last_activity_at)}`);
    return parts.join(" · ");
});
const nextTaskText = computed(() => {
    const task = summary.value?.next_task;
    if (!task) return "";
    return `${task.start_time ? shortDate(task.start_time) + " — " : ""}${task.label}`;
});

// a new task of the company: due tomorrow at 10:00 (as in the feed's composer), the company already chosen
function newTaskData() {
    const start = new Date();
    start.setDate(start.getDate() + 1);
    start.setHours(10, 0, 0, 0);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    return {
        id: -1,
        label: "",
        result: null,
        closed_at: "",
        start_time: start.toISOString(),
        start: start.toISOString(),
        end_time: end.toISOString(),
        end: end.toISOString(),
        company: { id: company.value.id, name: company.value.name },
        allDay: false,
    };
}

useRecordTitle(computed(() => (isAdd ? null : company.value.name)), isAdd ? "Новая компания" : "Компания");
// after the name in the toolbar: «Старый клиент · ведёт … · сделок нет»; on its right the phone, the e-mail
// and the next task (the owner: «зачем это, сделай сверху» about a second header under the toolbar)
usePageHead(() => {
    if (isAdd || !company.value.id) return null;
    const links: PageHeadLink[] = [];
    const phone = String(company.value.phone ?? "").trim();
    const email = String(company.value.email ?? "").trim();
    if (phone) links.push({ key: "phone", icon: "ph:phone", label: phone, href: telHref(phone), title: "Позвонить" });
    if (email) links.push({ key: "email", icon: "ph:envelope", label: email, href: `mailto:${email}`, title: "Написать письмо" });
    links.push({
        key: "new-deal",
        icon: "ph:handshake",
        label: "Сделка",
        to: `/deals/new?company=${company.value.id}`,
        title: "Новая сделка с этой компанией",
        compact: true,
    });
    links.push({
        key: "new-task",
        icon: "ph:calendar-plus",
        label: "Задача",
        modal: { id: "CompanyCardTaskModal", data: newTaskData() },
        title: "Поставить задачу по этой компании",
        compact: true,
    });
    if (nextTaskText.value) links.push({ key: "task", icon: "ph:calendar-check", label: nextTaskText.value, title: "Ближайшая задача" });
    return { subtitle: headline.value, links };
});

async function loadCompany() {
    await runCompany(companiesService.get(route.params.id as string).exec());
    applyResponsible();
    applyCtrAgents(company.value.users);
    ctrAgentsStore.primaryContactId = (company.value as any).primary_contact_id ?? null;
    applyCompanyFillers();
}

// TODO: fix validation
// watch([fillers, company], () => {
//     for (const filler of fillers.value.company || []) {
//         if (
//             company.value.fillers?.some(
//                 (cf) => cf.filler.id === filler.id
//             )
//         )
//             continue;
//         if (!company.value.fillers) company.value.fillers = [];
//         let fillerValue = {
//             id: filler.id,
//             value: "",
//             filler,
//             new: false,
//             created_at: new Date().toISOString(),
//             tempId: Math.random().toString(32).slice(2),
//         };

//         company.value.fillers.push(fillerValue);
//         if (filler.is_required)
//             schema[fillerValue.tempId] = [required("Обязательное поле")];
//     }

//     for (const filler of fillers.value.user || []) {
//         for (const agent of company.value.ctr_agents ?? []) {
//             if (agent.fillers?.some((af) => af.filler.id === filler.id))
//                 continue;
//             if (!agent.fillers) agent.fillers = [];
//             let fillerValue = {
//                 filler_id: filler.id,
//                 value: "",
//                 filler,
//                 new: true,
//                 created_at: new Date().toISOString(),
//                 tempId: Math.random().toString(32).slice(2),
//             };

//             agent.fillers.push(fillerValue);
//             if (filler.is_required)
//                 schema[fillerValue.tempId] = [required("Обязательное поле")];
//         }
//     }
// });

const user = useState<User>("user");
// the extra fields are set up on their own settings page now (the tab «Настройка» of the card is gone):
// the admin gets a link «Настроить поля» under them
const isAdmin = computed(() => user.value?.role === UserRole.Admin);

// «Контакты 3», «Сделки 5»: how many there are, without opening the tab
const withCount = (label: string, count?: number) => (count ? `${label} ${count}` : label);

const tabs = computed(() => {
    const generalTabs = [
        { label: "Общее", value: "general", order: 1 },
        { label: "Реквизиты", value: "requisites", order: 2 },
        { label: withCount("Контакты", ctrAgentsStore.ctrAgents?.length), value: "contacts", order: 2.5 },
    ];

    if (!isAdd) {
        generalTabs.push({ label: withCount("Сделки", summary.value?.deal_count), value: "deals", order: 2.7 });
        generalTabs.push({ label: "Файлы", value: "files", order: 3 });
        generalTabs.push({ label: "Звонки", value: "recordings", order: 4 });
        generalTabs.push({ label: "История", value: "history", order: 4.5 });
    }

    return generalTabs.sort((a, b) => a.order - b.order);
});

// The form shows every extra field of companies; GET /companies/:id gives the company's values
// as { id: the id of the value, filler_id, value }
const applyCompanyFillers = () => {
    const values: any[] = company.value.fillers ?? [];
    company.value.fillers = fillers.value.company.map((filler) => {
        const saved = values.find((cf) => cf.filler_id === filler.id);
        return {
            ...filler,
            value: saved?.value || undefined,
            value_id: saved?.id,
        };
    }) as any;
    for (const filler of fillers.value.company) {
        if (filler.is_required) schema[fillerKey(filler)] = [required("Обязательное поле")];
    }
};

onMounted(async () => {
    // Fetch fillers
    await fetchFillers(fillersService.find({ target: "company" }).exec());

    // Fetch company
    if (route.params.id !== "new") {
        await runCompany(
            companiesService.get(route.params.id as string).exec()
        );
    }

    // Add default user in creating new company
    if (isAdd) {
        $reset();
        addCtrAgent();
        // a new client is led by the one who adds it (another employee can be picked)
        responsibleId.value = user.value && user.value.role !== UserRole.CtrAgent ? user.value.id : null;
    } else {
        applyResponsible();
        applyCtrAgents(company.value.users);
        ctrAgentsStore.primaryContactId = (company.value as any).primary_contact_id ?? null;
    }

    applyCompanyFillers();
});

definePageMeta({
    authRoute: true,
    layout: "no-min-height",
    verbose: "Компания",
    verboseNew: "Новая компания",
});
</script>

<style scoped>
/* the fields: two columns when the panel has room for them (from about 320 px: the usual third of a screen), else
   one; the phone and the e-mail stand side by side only in a wide panel (an address does not fit half of a narrow
   one). No container query: its containment would catch the windows (position: fixed) opened inside the form */
.card-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 9.5rem), 1fr));
    gap: 0.75rem;
    align-items: start;
}
.card-pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: 0.75rem;
    align-items: start;
}

/* the tabs in one row that scrolls sideways (7 tabs wrapped into 3 rows in the narrow column) */
.company-card :deep(.nui-tabs-inner) {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: thin;
}
.company-card :deep(.nui-tabs-inner > a) {
    flex-shrink: 0;
    white-space: nowrap;
}
</style>
