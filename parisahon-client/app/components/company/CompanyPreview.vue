<template>
    <!-- the quick view of a company next to the list (LISTS-U1): who it is, how to reach it, its fields and people,
         its history with the composer (a note, a task) and its deals. The list stays where it was and can be
         clicked: another row opens in the same panel. «Открыть карточку» leads to the whole card. -->
    <Transition :duration="250" name="company-preview">
        <aside
            v-if="props.id"
            class="fixed right-0 top-0 z-[9990] flex h-full w-full flex-col border-l border-muted-200 bg-white shadow-2xl shadow-muted-900/20 dark:border-muted-700 dark:bg-muted-800 md:max-w-2xl"
            data-company-preview
            aria-label="Быстрый просмотр компании"
        >
            <header class="flex items-start gap-2 border-b border-muted-200 px-4 py-3 dark:border-muted-700">
                <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <BasePlaceload v-if="loading && !company.id" class="h-6 w-48 rounded-md" />
                        <h2 v-else class="min-w-0 break-words text-lg font-medium text-muted-900 dark:text-white" data-preview-name>
                            {{ company.name }}
                        </h2>
                        <span
                            v-if="company.id"
                            class="shrink-0 rounded-full px-2 py-0.5 text-xs"
                            :class="company.is_old
                                ? 'bg-muted-100 text-muted-600 dark:bg-muted-700 dark:text-muted-200'
                                : 'bg-success-500/15 text-success-700 dark:text-success-300'"
                        >{{ company.is_old ? 'Старый клиент' : 'Новый клиент' }}</span>
                    </div>
                    <p v-if="headline" class="mt-0.5 text-xs text-muted-500 dark:text-muted-400">{{ headline }}</p>
                </div>
                <NuxtLink
                    v-if="props.id"
                    :to="{ name: 'lists-companies-id', params: { id: props.id } }"
                    class="shrink-0"
                    data-preview-open
                >
                    <BaseButton size="sm" color="primary">
                        <Icon name="ph:arrow-square-out" class="me-1.5 size-4" />
                        Открыть карточку
                    </BaseButton>
                </NuxtLink>
                <button
                    type="button"
                    class="shrink-0 rounded-md p-1.5 text-muted-600 hover:bg-muted-100 dark:text-muted-200 dark:hover:bg-muted-700"
                    title="Закрыть (Esc)"
                    data-preview-close
                    @click="emit('close')"
                ><Icon name="ph:x" class="size-5" /></button>
            </header>

            <p v-if="failed" class="p-4 text-sm text-danger-600" role="alert">{{ failed }}</p>

            <template v-else>
                <!-- how to reach the client, what is next -->
                <div class="flex flex-wrap items-center gap-2 border-b border-muted-200 px-4 py-2 text-sm dark:border-muted-700">
                    <a
                        v-if="company.phone"
                        :href="telHref(company.phone)"
                        class="inline-flex items-center gap-1.5 rounded-md border border-muted-200 px-2.5 py-1 text-muted-700 hover:border-primary-500 hover:text-primary-600 dark:border-muted-600 dark:text-muted-100"
                        title="Позвонить"
                    ><Icon name="ph:phone" class="size-4" />{{ formatPhone(company.phone) }}</a>
                    <NuxtLink
                        v-if="company.email"
                        :to="{ path: '/mails/new', query: { to: company.email } }"
                        class="inline-flex items-center gap-1.5 rounded-md border border-muted-200 px-2.5 py-1 text-muted-700 hover:border-primary-500 hover:text-primary-600 dark:border-muted-600 dark:text-muted-100"
                        title="Написать письмо"
                    ><Icon name="ph:envelope-simple" class="size-4" />{{ company.email }}</NuxtLink>
                    <NuxtLink
                        v-if="company.id"
                        :to="{ path: '/deals/new', query: { company: company.id, company_name: company.name } }"
                        class="inline-flex items-center gap-1.5 rounded-md border border-muted-200 px-2.5 py-1 text-muted-700 hover:border-primary-500 hover:text-primary-600 dark:border-muted-600 dark:text-muted-100"
                        title="Новая сделка с этой компанией"
                    ><Icon name="ph:plus" class="size-4" />Сделка</NuxtLink>
                    <span
                        v-if="summary?.next_task"
                        class="inline-flex min-w-0 items-center gap-1.5 text-xs"
                        :class="isOverdue(summary.next_task.start_time) ? 'text-danger-600' : 'text-muted-500 dark:text-muted-400'"
                        title="Ближайшая задача"
                    >
                        <Icon name="ph:calendar-check" class="size-4 shrink-0" />
                        <span class="truncate">{{ summary.next_task.label }}<template v-if="summary.next_task.start_time"> · {{ dueText(summary.next_task.start_time) }}</template></span>
                    </span>
                </div>

                <!-- the fields that are filled, the people -->
                <div
                    v-if="fields.length || people.length"
                    class="max-h-[34%] shrink-0 overflow-y-auto border-b border-muted-200 px-4 py-3 dark:border-muted-700"
                >
                    <dl v-if="fields.length" class="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2" data-preview-fields>
                        <div v-for="field in fields" :key="field.label" class="flex min-w-0 gap-2">
                            <dt class="shrink-0 text-muted-400">{{ field.label }}</dt>
                            <dd class="min-w-0 break-words text-muted-800 dark:text-muted-100">{{ field.value }}</dd>
                        </div>
                    </dl>
                    <div v-if="people.length" :class="fields.length ? 'mt-3' : ''">
                        <h3 class="text-xs font-medium uppercase tracking-wide text-muted-400">Контакты · {{ people.length }}</h3>
                        <ul class="mt-1 flex flex-col gap-1 text-sm">
                            <li v-for="person in people" :key="person.id" class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                <NuxtLink
                                    :to="{ name: 'lists-contacts-id', params: { id: person.id } }"
                                    class="font-medium text-muted-800 hover:text-primary-600 dark:text-muted-100"
                                >{{ person.username || 'Без имени' }}</NuxtLink>
                                <a v-if="person.phone" :href="telHref(person.phone)" class="text-muted-500 hover:text-primary-600">{{ formatPhone(person.phone) }}</a>
                                <NuxtLink
                                    v-if="person.email"
                                    :to="{ path: '/mails/new', query: { to: person.email } }"
                                    class="text-muted-500 hover:text-primary-600"
                                >{{ person.email }}</NuxtLink>
                            </li>
                        </ul>
                    </div>
                </div>

                <div class="flex shrink-0 items-center gap-1 px-4 pt-2 text-sm" role="tablist">
                    <button
                        v-for="tab in tabs"
                        :key="tab.value"
                        type="button"
                        role="tab"
                        class="rounded-md px-3 py-1"
                        :class="activeTab === tab.value
                            ? 'bg-muted-100 font-medium text-muted-900 dark:bg-muted-700 dark:text-white'
                            : 'text-muted-500 hover:bg-muted-50 dark:text-muted-300 dark:hover:bg-muted-700/60'"
                        :aria-selected="activeTab === tab.value"
                        @click="activeTab = tab.value"
                    >{{ tab.label }}</button>
                </div>
                <div class="flex min-h-0 flex-1 flex-col px-4 pb-2 pt-2">
                    <!-- the history with the composer: a note or a task without leaving the list -->
                    <CompanyFeed
                        v-if="company.id && activeTab === 'feed'"
                        :key="company.id"
                        :company="company"
                        :company-id="company.id"
                        class="min-h-0 flex-1"
                    />
                    <div v-else-if="company.id && activeTab === 'deals'" class="min-h-0 flex-1 overflow-y-auto">
                        <CompanyDeals :key="company.id" :company-id="company.id" />
                    </div>
                </div>
            </template>
        </aside>
    </Transition>
</template>

<script lang="ts" setup>
import { onKeyStroke } from "@vueuse/core";

import CompanyDeals from "~/components/company/CompanyDeals.vue";
import CompanyFeed from "~/components/company/CompanyFeed.vue";
import { agoText, dueText, isOverdue } from "~/components/company/companyList";
import { telHref } from "~/composables/usePageHead";
import type { Filler } from "~/types/filler";
import type { Company } from "~/types/user";
import { formatPhone } from "~/utils/format";

const props = defineProps<{
    // the company shown; null: the panel is closed
    id: number | null;
    // the extra fields of companies (their names): the list has loaded them
    fillers?: Filler[];
}>();
const emit = defineEmits<{ close: [] }>();

type Summary = {
    deal_count: number;
    open_deal_count: number;
    agent: { id: number; username: string } | null;
    last_activity_at: string | null;
    next_task: { id: number; label: string; start_time: string | null } | null;
};

const companiesService = useService("companies", { auth: true });
const company = ref<Company>({} as Company);
const loading = ref(false);
const failed = ref("");
const activeTab = ref<"feed" | "deals">("feed");

const summary = computed(() => (company.value as any).summary as Summary | undefined);
const people = computed(() => ((company.value as any).users ?? []) as { id: number; username: string; phone?: string; email?: string }[]);

const headline = computed(() => {
    const s = summary.value;
    if (!s) return "";
    const parts: string[] = [];
    if (s.agent) parts.push(`ведёт ${s.agent.username}`);
    parts.push(s.deal_count ? `сделок открыто ${s.open_deal_count} из ${s.deal_count}` : "сделок нет");
    if (s.last_activity_at) parts.push(`последняя активность ${agoText(s.last_activity_at)}`);
    return parts.join(" · ");
});

const tabs = computed(() => [
    { value: "feed" as const, label: "История" },
    { value: "deals" as const, label: summary.value?.deal_count ? `Сделки · ${summary.value.deal_count}` : "Сделки" },
]);

/** the filled fields: the extra ones by their names, then the requisites that matter at a glance */
const fields = computed(() => {
    const out: { label: string; value: string }[] = [];
    const values: any[] = (company.value as any).fillers ?? [];
    for (const filler of props.fillers ?? []) {
        const value = String(values.find((v) => v.filler_id === filler.id)?.value ?? "").trim();
        if (value) out.push({ label: filler.field, value });
    }
    const inn = String((company.value as any).inn ?? "").trim();
    if (inn) out.push({ label: "ИНН", value: inn });
    return out;
});

let request = 0;
async function load(id: number) {
    const mine = ++request;
    loading.value = true;
    failed.value = "";
    const result = await promiseResult(companiesService.get(String(id)).exec());
    // another row was clicked while this one was loading
    if (mine !== request) return;
    loading.value = false;
    if (!result.ok) {
        failed.value = `Не удалось открыть компанию: ${result.error.message}`;
        return;
    }
    company.value = result.value as Company;
}

watch(() => props.id, (id) => {
    company.value = {} as Company;
    activeTab.value = "feed";
    if (id) load(id);
}, { immediate: true });

onKeyStroke("Escape", (e) => {
    if (!props.id) return;
    // Esc in a field of the composer leaves the field first
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable=true]")) return (target as HTMLElement).blur();
    emit("close");
});
</script>

<style>
.company-preview-enter-active,
.company-preview-leave-active {
    transition: transform 0.25s ease, opacity 0.25s ease;
}
.company-preview-enter-from,
.company-preview-leave-to {
    transform: translateX(100%);
    opacity: 0;
}
</style>
