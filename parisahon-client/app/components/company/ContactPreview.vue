<template>
    <!-- the quick view of a contact next to the list, as of the companies (CompanyPreview): who it is, its company and
         manager, how to reach it, its filled fields and its deals. Another row opens in the same panel;
         «Открыть карточку» leads to the whole card with the history. -->
    <Transition :duration="250" name="company-preview">
        <aside
            v-if="props.id"
            class="fixed right-0 top-0 z-[9990] flex h-full w-full flex-col border-l border-muted-200 bg-white shadow-2xl shadow-muted-900/20 dark:border-muted-700 dark:bg-muted-800 md:max-w-2xl"
            data-contact-preview
            aria-label="Быстрый просмотр контакта"
        >
            <header class="flex items-start gap-2 border-b border-muted-200 px-4 py-3 dark:border-muted-700">
                <div class="min-w-0 flex-1">
                    <BasePlaceload v-if="loading && !contact.id" class="h-6 w-48 rounded-md" />
                    <h2 v-else class="min-w-0 break-words text-lg font-medium text-muted-900 dark:text-white" data-preview-name>
                        {{ contact.username || 'Без имени' }}
                    </h2>
                    <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-500 dark:text-muted-400">
                        <NuxtLink
                            v-if="contact.company?.id"
                            :to="{ name: 'lists-companies-id', params: { id: contact.company.id } }"
                            class="inline-flex items-center gap-1 hover:text-primary-600"
                        ><Icon name="ph:buildings" class="size-3.5" />{{ contact.company.name }}</NuxtLink>
                        <span v-else-if="contact.id">без компании</span>
                        <span v-if="manager">· ведёт {{ manager }}</span>
                    </p>
                </div>
                <NuxtLink
                    v-if="props.id"
                    :to="{ name: 'lists-contacts-id', params: { id: props.id } }"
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
                <!-- how to reach the client -->
                <div class="flex flex-wrap items-center gap-2 border-b border-muted-200 px-4 py-2 text-sm dark:border-muted-700">
                    <a
                        v-if="contact.phone"
                        :href="telHref(contact.phone)"
                        class="inline-flex items-center gap-1.5 rounded-md border border-muted-200 px-2.5 py-1 text-muted-700 hover:border-primary-500 hover:text-primary-600 dark:border-muted-600 dark:text-muted-100"
                        title="Позвонить"
                    ><Icon name="ph:phone" class="size-4" />{{ formatPhone(contact.phone) }}</a>
                    <a
                        v-if="whatsappLink(contact.phone)"
                        :href="whatsappLink(contact.phone)!"
                        target="_blank"
                        rel="noopener"
                        class="inline-flex items-center gap-1.5 rounded-md border border-muted-200 px-2.5 py-1 text-muted-700 hover:border-success-500 hover:text-success-600 dark:border-muted-600 dark:text-muted-100"
                        title="Написать в WhatsApp"
                    ><Icon name="ph:whatsapp-logo" class="size-4" />WhatsApp</a>
                    <NuxtLink
                        v-if="contact.email"
                        :to="{ path: '/mails/new', query: { to: contact.email } }"
                        class="inline-flex items-center gap-1.5 rounded-md border border-muted-200 px-2.5 py-1 text-muted-700 hover:border-primary-500 hover:text-primary-600 dark:border-muted-600 dark:text-muted-100"
                        title="Написать письмо"
                    ><Icon name="ph:envelope-simple" class="size-4" />{{ contact.email }}</NuxtLink>
                    <NuxtLink
                        v-if="contact.id"
                        :to="dealLink"
                        class="inline-flex items-center gap-1.5 rounded-md border border-muted-200 px-2.5 py-1 text-muted-700 hover:border-primary-500 hover:text-primary-600 dark:border-muted-600 dark:text-muted-100"
                        title="Новая сделка с этим контактом"
                    ><Icon name="ph:plus" class="size-4" />Сделка</NuxtLink>
                </div>

                <!-- the filled fields -->
                <dl
                    v-if="fields.length"
                    class="grid max-h-[30%] shrink-0 grid-cols-1 gap-x-6 gap-y-1.5 overflow-y-auto border-b border-muted-200 px-4 py-3 text-sm dark:border-muted-700 sm:grid-cols-2"
                    data-preview-fields
                >
                    <div v-for="field in fields" :key="field.label" class="flex min-w-0 gap-2">
                        <dt class="shrink-0 text-muted-400">{{ field.label }}</dt>
                        <dd class="min-w-0 break-words text-muted-800 dark:text-muted-100">{{ field.value }}</dd>
                    </div>
                </dl>

                <h3 class="shrink-0 px-4 pt-3 text-xs font-medium uppercase tracking-wide text-muted-400">Сделки</h3>
                <div class="min-h-0 flex-1 overflow-y-auto px-4 pb-3 pt-1">
                    <ContactDeals v-if="contact.id" :key="contact.id" :contact-id="contact.id" />
                </div>
            </template>
        </aside>
    </Transition>
</template>

<script lang="ts" setup>
import { onKeyStroke } from "@vueuse/core";

import ContactDeals from "~/components/company/ContactDeals.vue";
import { whatsappLink } from "~/components/company/cardLayout";
import { telHref } from "~/composables/usePageHead";
import { formatPhone } from "~/utils/format";

const props = defineProps<{
    // the contact shown; null: the panel is closed
    id: number | null;
    // who leads it, as the list shows it (the card answers with the «Ответственный» only)
    agentName?: string | null;
}>();
const emit = defineEmits<{ close: [] }>();

type PreviewContact = {
    id?: number;
    username?: string;
    phone?: string | null;
    email?: string | null;
    company?: { id: number; name: string } | null;
    responsible?: { id: number; username: string } | null;
    user_fillers?: { value: string; filler?: { field: string } }[];
};

const userService = useService("users", { auth: true });
const contact = ref<PreviewContact>({});
const loading = ref(false);
const failed = ref("");

const manager = computed(() => contact.value.responsible?.username ?? props.agentName ?? "");
const fields = computed(() =>
    (contact.value.user_fillers ?? [])
        .filter((f) => String(f.value ?? "").trim() && f.filler?.field)
        .map((f) => ({ label: f.filler!.field, value: String(f.value).trim() })),
);
const dealLink = computed(() => ({
    path: "/deals/new",
    query: {
        contact: contact.value.id,
        ...(contact.value.company?.id ? { company: contact.value.company.id, company_name: contact.value.company.name } : {}),
    },
}));

let request = 0;
async function load(id: number) {
    const mine = ++request;
    loading.value = true;
    failed.value = "";
    const result = await promiseResult(userService.get(String(id)).exec());
    // another row was clicked while this one was loading
    if (mine !== request) return;
    loading.value = false;
    if (!result.ok) {
        failed.value = `Не удалось открыть контакт: ${result.error.message}`;
        return;
    }
    contact.value = result.value as PreviewContact;
}

watch(() => props.id, (id) => {
    contact.value = {};
    if (id) load(id);
}, { immediate: true });

onKeyStroke("Escape", (e) => {
    if (!props.id) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable=true]")) return (target as HTMLElement).blur();
    emit("close");
});
</script>
