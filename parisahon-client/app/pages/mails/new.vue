<template>
    <div :class="embedded ? 'w-full' : 'max-w-3xl'">
        <form @submit.prevent="onSend" id="email-form"></form>
        <!-- a letter set to go later or one that could not go: it is in «Черновики» -->
        <div
            v-if="draftState?.status === 'scheduled' || draftState?.status === 'failed'"
            class="mb-3 rounded-md px-3 py-2 text-sm"
            :class="draftState.status === 'failed' ? 'bg-danger-500/10 text-danger-700 dark:text-danger-300' : 'bg-primary-500/10 text-primary-800 dark:text-primary-200'"
        >
            <template v-if="draftState.status === 'scheduled'">
                Письмо запланировано на {{ formatDate(draftState.send_at) }}. Если его изменить, оно станет черновиком: запланируйте или отправьте его снова.
            </template>
            <template v-else>Письмо не отправлено: {{ draftState.error }}</template>
        </div>
        <div class="flex flex-col gap-3">
            <div class="flex flex-col gap-3">
                <BaseSelect :loading="transportersLoading" name="transporter_id" form="email-form" label="От" v-model="transporterId">
                    <option v-for="transporter of transporters" :value="String(transporter.id)">{{ transporter.email }}</option>
                    <option value="">Общий ящик компании</option>
                </BaseSelect>
                <p v-if="!transportersLoading && !transporters?.length" class="text-sm text-muted-500 dark:text-muted-400">
                    Письмо уйдёт с общего ящика компании. Свой ящик можно подключить в <NuxtLink to="/mails/settings" class="underline">Почта → Настройки</NuxtLink>.
                </p>
                <!-- «Кому», «Копия», «Скрытая копия»: an address typed by hand, or a contact / company of the CRM from the hints -->
                <template v-for="key of shownKeys" :key="key">
                    <form @submit.prevent="onRecepientSubmit(key)">
                        <BaseInput
                            v-model="typed[key]"
                            :label="keyLabels[key]"
                            type="text"
                            :icon="key === 'to' ? 'ph:envelope-simple' : 'ph:at'"
                            name="email"
                            placeholder="Имя контакта, компания или адрес"
                            :required="key === 'to' && recepients.to.length < 1"
                            autocomplete="off"
                            @input="() => onTyping(key)"
                            @focus="() => activeField = key"
                        />
                        <p class="mt-1 text-xs text-muted-500 dark:text-muted-400">
                            <template v-if="key === 'bcc'">Получатели скрытой копии не видны остальным. </template>
                            Несколько адресов — через запятую или по Enter
                            <button v-if="key === 'cc' && !showBcc" type="button" class="ms-2 text-primary-600 hover:underline dark:text-primary-300" @click="showBcc = true">+ Скрытая копия</button>
                        </p>
                    </form>
                    <ul
                        v-if="activeField === key && hints.length"
                        class="-mt-2 flex flex-col divide-y divide-muted-200 rounded-md border border-muted-200 bg-white text-sm dark:divide-muted-700 dark:border-muted-700 dark:bg-muted-800"
                    >
                        <li v-for="hint of hints" :key="hint.kind + hint.id + hint.email">
                            <button type="button" class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted-50 dark:hover:bg-muted-900" @click="() => addHint(key, hint)">
                                <Icon :name="hint.kind === 'company' ? 'ph:buildings' : 'ph:user'" class="size-4 shrink-0 text-muted-400" />
                                <span class="min-w-0 flex-1 truncate">
                                    <span class="text-muted-900 dark:text-white">{{ hint.name }}</span>
                                    <span class="text-muted-500 dark:text-muted-400"> · {{ hint.email }}</span>
                                </span>
                            </button>
                        </li>
                    </ul>
                    <div v-if="recepients[key].length" class="flex flex-wrap gap-2">
                        <template v-for="(email, i) in recepients[key]" :key="email">
                            <BaseSnack size="sm" @delete="() => recepients[key].splice(i, 1)">{{ email }}</BaseSnack>
                            <input type="hidden" :name="key + '[]'" :value="email" form="email-form" />
                        </template>
                    </div>
                </template>
                <BaseInput label="Тема" name="subject" v-model="emailSubject" form="email-form" />
                <!-- the deal the letter is written from: it goes into its history and no other -->
                <BaseAutocomplete
                    v-model="selectedDeal"
                    label="Сделка"
                    placeholder="Название или номер сделки (необязательно)"
                    :fixed="true"
                    :items="deals"
                    :properties="{label: 'label', value: 'id', sublabel: (deal: Deal) => `№${deal.display_id ?? deal.id}`}"
                    :display-value="(deal: Deal) => deal?.label ? `№${deal.display_id ?? deal.id} ${deal.label}` : ''"
                    dropdown
                    clearable
                    @input="onDealInput"
                />
                <BaseSelect v-if="templates.length" label="Шаблон" v-model="template" placeholder="Выберите шаблон" :loading="templatesLoading" form="email-form">
                    <option v-for="template of templates" :value="template.id">{{ template.name }}</option>
                </BaseSelect>
                <div class="bg-white dark:bg-transparent text-sm rounded-md border border-muted-300 dark:border-muted-700 pb-2">
                    <Editor
                        ref="editorRef"
                        v-model="emailBody"
                        form="email-form"
                        :saved-files="draft.files.value"
                        @files-changed="draft.touch()"
                        @remove-saved="draft.removeFile"
                    />
                    <SignaturePreview v-model="withSignature" />
                    <MailAssistant v-model:body="emailBody" v-model:subject="emailSubject" :deal-id="selectedDeal?.id" />
                </div>
                <!-- «Переслать»: the letter goes under the text, with the files left in the list -->
                <div v-if="forwarded" class="rounded-md border border-muted-300 p-3 text-sm dark:border-muted-700">
                    <div class="mb-2 flex items-center gap-2 font-medium text-muted-800 dark:text-muted-100">
                        <Icon name="ph:arrow-bend-up-right" class="size-4" />
                        Пересылаемое письмо добавится под вашим текстом
                    </div>
                    <div class="text-xs text-muted-500 dark:text-muted-400">
                        От: {{ forwarded.from_name ? `${forwarded.from_name} <${forwarded.from}>` : forwarded.from }}
                        · {{ forwarded.sent_at ? new Date(forwarded.sent_at).toLocaleString('ru') : '' }}
                        · {{ forwarded.subject }}
                    </div>
                    <ul v-if="forwarded.files?.length" class="mt-2 flex flex-wrap gap-2">
                        <li
                            v-for="file of forwarded.files"
                            :key="file.id"
                            class="flex items-center gap-2 rounded-md px-2 py-1"
                            :class="forwardFileIds.includes(file.id) ? 'bg-muted-100 dark:bg-muted-800' : 'bg-transparent line-through opacity-60'"
                        >
                            <Icon name="ph:paperclip" class="size-4 shrink-0" />
                            <span class="max-w-[14rem] truncate">{{ file.name }}</span>
                            <button
                                type="button"
                                class="text-xs text-primary-600 hover:underline dark:text-primary-300"
                                @click="toggleForwardFile(file.id)"
                            >
                                {{ forwardFileIds.includes(file.id) ? 'убрать' : 'вернуть' }}
                            </button>
                        </li>
                    </ul>
                    <details class="mt-2">
                        <summary class="cursor-pointer text-xs text-primary-600 dark:text-primary-300">Показать письмо</summary>
                        <div class="mt-2">
                            <MailBody
                                :html="forwardedView.html ? forwardedView.main + forwardedView.quote : null"
                                :text="[forwardedView.main, forwardedView.quote].filter(Boolean).join('\n\n')"
                            />
                        </div>
                    </details>
                </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <BaseButton
                    color="primary"
                    type="submit"
                    form="email-form"
                    :loading="isLoading"
                    :disabled="isLoading"
                >
                    <Icon name="ph:paper-plane" class="me-2" />
                    Отправить
                </BaseButton>
                <ScheduleSend :disabled="isLoading" @schedule="onSchedule" />
                <RemindSelect v-model="remindDays" />
                <BaseButton v-if="draft.draftId.value" variant="pastel" color="danger" @click="discardDraft">Удалить черновик</BaseButton>
                <span class="text-xs text-muted-400">
                    <template v-if="draft.saving.value">Сохраняю черновик…</template>
                    <template v-else-if="draft.failed.value">Черновик не сохранён: {{ draft.failed.value }}</template>
                    <template v-else-if="draft.savedAt.value">Черновик сохранён в {{ draft.savedAt.value.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) }}</template>
                </span>
            </div>
        </div>
    </div>
</template>

<script lang="ts" setup>
import type BaseSnack from '~/components/base/BaseSnack.vue';
import Editor from '~/components/common/Editor.vue';
import BaseSelect from '~/components/form/BaseSelect.vue';
import MailAssistant from '~/components/mail/MailAssistant.vue';
import MailBody from '~/components/mail/MailBody.vue';
import RemindSelect from '~/components/mail/RemindSelect.vue';
import { UNDO_SECONDS, useUndoSend } from '~/composables/useUndoSend';
import ScheduleSend from '~/components/mail/ScheduleSend.vue';
import SignaturePreview from '~/components/mail/SignaturePreview.vue';
import { useAsync } from '~/composables/useAsync';
import { useMailDraft } from '~/composables/useMailDraft';
import type { Deal } from '~/types/deal';
import type { Email, MailDraft, Template, Transporter } from '~/types/mail';
import { letterParts } from '~/utils/mailView';
import { promiseResult } from '~/utils/result';
import { debounce } from '~/utils/search';

definePageMeta({
    authRoute: true,
    layout: 'account',
    verbose: 'Новое письмо',
    subject: 'Mail'
});

/** Shown as a window over the list of Mail (useMailCompose): `params` instead of the address, «done» when sent. */
const props = defineProps<{ embedded?: boolean; params?: Record<string, string> }>();
const emit = defineEmits<{ (e: 'done'): void }>();

if (!props.embedded) {
    useHead({
        title: 'Новое письмо'
    });
}

type Key = 'to' | 'cc' | 'bcc';
type Hint = { kind: 'contact' | 'company'; id: number; name: string; email: string };

const route = useRoute();
// what the form is opened with: the window's parameters, or the address (?to=…&deal=…&forward=…&draft=…)
const q = computed<Record<string, unknown>>(() => props.params ?? (route.query as Record<string, unknown>));
const undo = useUndoSend();
// «Напомнить, если не ответят» in so many days
const remindDays = ref<number | null>(null);
// "" = the shared mailbox of the company; the user's own mailbox when there is one
const transporterId = ref('');
const keyLabels: Record<Key, string> = { to: 'Кому *', cc: 'Копия', bcc: 'Скрытая копия' };
const showBcc = ref(false);
const shownKeys = computed<Key[]>(() => (showBcc.value ? ['to', 'cc', 'bcc'] : ['to', 'cc']));
const mailService = useService('emails', {auth: true});
const draftService = useService('emails/drafts', {auth: true});
const transporterService = useService('emails/transporters', {auth: true});
const templateService = useService('emails/templates', {auth: true});
const contactService = useService('contacts', {auth: true});
const companyService = useService('companies', {auth: true});
const dealService = useService('deals', {auth: true});
const toast = useToast('GlobalToast');
const emailBody = ref('');
const emailSubject = ref('');
const template = ref();
// the server adds the signature under the text (in the editor it lost its formatting)
const withSignature = ref(true);
const recepients = reactive<Record<Key, string[]>>({cc: [], to: [], bcc: []});
const typed = reactive<Record<Key, string>>({cc: '', to: '', bcc: ''});
const editorRef = ref<InstanceType<typeof Editor>>();
// «Переслать»: the letter forwarded and its files that go with it
const forwarded = ref<Email | null>(null);
const forwardFileIds = ref<number[]>([]);
const forwardedView = computed(() => letterParts(forwarded.value));
// a draft opened from «Черновики»: the letter it answers, its state
const replyToEmailId = ref<number | null>(null);
const withQuote = ref(true);
const draftState = ref<MailDraft | null>(null);
const activeField = ref<Key | null>(null);
const hints = ref<Hint[]>([]);
const deals = ref<Deal[]>([]);
const selectedDeal = ref<Deal>();
const { runAsync, isLoading } = useAsync();
const { run, data: transporters, isLoading: transportersLoading } = useAsync<Transporter[]>([]);
const { data: templates, isLoading: templatesLoading, run: runTemplates } = useAsync<Template[]>([]);

/** "a@b.uz, c@d.uz; e@f.uz" -> three addresses */
function splitAddresses(value: unknown): string[] {
    return String(value ?? '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
}

function addAddresses(key: Key, value: unknown) {
    for (const email of splitAddresses(value)) {
        if (!recepients[key].includes(email)) recepients[key].push(email);
    }
}

function onRecepientSubmit(key: Key) {
    addAddresses(key, typed[key]);
    typed[key] = '';
    hints.value = [];
}

function addHint(key: Key, hint: Hint) {
    addAddresses(key, hint.email);
    typed[key] = '';
    hints.value = [];
}

/** Contacts and companies of the CRM with an e-mail, by the words typed (a typed address with "@" is not searched). */
const searchHints = debounce(async (text: string) => {
    if (text.length < 2 || text.includes('@') || text.includes(',')) {
        hints.value = [];
        return;
    }
    const [people, companies] = await Promise.all([
        promiseResult(contactService.find({ q: text, role: 'ctr_agent', limit: 8 }).exec()),
        promiseResult(companyService.find({ q: text, limit: 8 }).exec()),
    ]);
    const found: Hint[] = [];
    for (const contact of (people.ok ? (people.value as any)?.data : []) ?? []) {
        if (contact?.email) found.push({ kind: 'contact', id: contact.id, name: [contact.username, contact.company?.name].filter(Boolean).join(' · '), email: contact.email });
    }
    for (const company of (companies.ok ? (companies.value as any)?.data : []) ?? []) {
        if (company?.email) found.push({ kind: 'company', id: company.id, name: company.name, email: company.email });
    }
    hints.value = found.slice(0, 10);
}, 300);

function onTyping(key: Key) {
    activeField.value = key;
    // a comma ends an address, as Enter does
    if (/[,;]\s*$/.test(typed[key])) {
        onRecepientSubmit(key);
        return;
    }
    searchHints(typed[key].trim());
}

const onDealInput = debounce(async (e: Event) => {
    const text = (e.target as HTMLInputElement).value?.trim();
    const result = await promiseResult(dealService.find({ label: text, limit: 20 }).exec());
    if (result.ok) deals.value = (result.value as any)?.data ?? [];
}, 300);

let lastTemplate: Template;
watch(template, (id) => {
    const found = templates.value.find((t) => t.id === id);
    if (found) {
        emailBody.value = found.template_body + emailBody.value;
        emailSubject.value = found.subject;
        lastTemplate = found;
    }
});

watch(transporters, () => {
    // no sender account: the letter goes from the shared mailbox (a draft keeps its own sender)
    if (draftState.value?.transporter_id) return;
    transporterId.value = transporters.value?.[0]?.id ? String(transporters.value[0].id) : '';
});

/** The letter as it is written, for the draft («Черновики»). */
function letterFields() {
    return {
        transporter_id: transporterId.value || null,
        to: [...recepients.to, ...splitAddresses(typed.to)],
        cc: [...recepients.cc, ...splitAddresses(typed.cc)],
        bcc: [...recepients.bcc, ...splitAddresses(typed.bcc)],
        subject: emailSubject.value ?? '',
        body: emailBody.value ?? '',
        deal_id: selectedDeal.value?.id ?? null,
        reply_to_email_id: replyToEmailId.value,
        forward_of_email_id: forwarded.value?.id ?? null,
        forward_file_ids: forwarded.value ? forwardFileIds.value : null,
        with_signature: withSignature.value,
        quote: withQuote.value,
        remind_days: remindDays.value,
    };
}

// a forwarded letter is worth a draft only with something written or an address
const draft = useMailDraft(letterFields, editorRef as any, {
    meaningful: (fields) => forwarded.value
        ? !!(String(fields.body ?? '').replace(/<[^>]*>|&nbsp;/g, '').trim() || fields.to?.length || fields.cc?.length || fields.bcc?.length)
        : !!(String(fields.body ?? '').replace(/<[^>]*>|&nbsp;/g, '').trim() || fields.subject?.trim() || fields.to?.length || fields.cc?.length || fields.bcc?.length),
});
watch(
    [emailBody, emailSubject, transporterId, withSignature, selectedDeal, forwardFileIds, remindDays, () => [...recepients.to, ...recepients.cc, ...recepients.bcc].join(',')],
    () => draft.touch(),
);

function toggleForwardFile(id: number) {
    forwardFileIds.value = forwardFileIds.value.includes(id)
        ? forwardFileIds.value.filter((f) => f !== id)
        : [...forwardFileIds.value, id];
}

function formatDate(value?: string | null) {
    return value ? new Date(value).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';
}

/** Sends the letter now, or at `sendAt` («Отправить позже»). */
async function submit(target: HTMLFormElement, sendAt?: string) {
    // what is typed but not yet added with Enter goes too
    for (const key of ['to', 'cc', 'bcc'] as Key[]) {
        addAddresses(key, typed[key]);
        typed[key] = '';
    }
    if (!recepients.to.length) {
        return toast.show({message: 'Укажите адрес получателя', type: 'error', timeout: 4000});
    }

    // a draft save under way ends first: its files go with the draft, the others with the form
    await draft.settle();
    const formData = new FormData(target);
    formData.delete('to[]');
    formData.delete('cc[]');
    formData.delete('bcc[]');
    for (const key of ['to', 'cc', 'bcc'] as Key[]) {
        for (const address of recepients[key]) formData.append(`${key}[]`, address);
    }
    if (!formData.get('transporter_id')) formData.delete('transporter_id');
    if (selectedDeal.value?.id) formData.append('deal_id', String(selectedDeal.value.id));
    if (replyToEmailId.value) {
        formData.append('reply_to_email_id', String(replyToEmailId.value));
        formData.append('quote', withQuote.value ? 'true' : 'false');
    }
    if (forwarded.value) {
        formData.append('forward_of_email_id', String(forwarded.value.id));
        formData.append('forward_file_ids', forwardFileIds.value.join(','));
    }
    if (draft.draftId.value) formData.append('draft_id', String(draft.draftId.value));
    if (sendAt) formData.append('send_at', sendAt);
    // sent now: it waits a few seconds, «Отменить» takes it back
    else formData.append('undo_seconds', String(UNDO_SECONDS));
    if (remindDays.value) formData.append('remind_days', String(remindDays.value));

    formData.append('body', emailBody.value ?? '');
    formData.append('with_signature', withSignature.value ? 'true' : 'false');

    const result = await promiseResult(runAsync(mailService.create(formData).exec()));
    if (!result.ok) {
        draft.resume();
        return toast.show({message: result.error.message, type: 'error', timeout: 5000});
    }
    draft.sent();
    // «Отменить отправку»: the bar under the list counts the seconds
    const undoable = !sendAt && undo.started(result.value, emailSubject.value?.trim() ?? '');
    if (!undoable) {
        const scheduled = (result.value as { scheduled?: boolean })?.scheduled;
        toast.show({
            message: scheduled ? `Письмо уйдёт ${formatDate(sendAt)}: оно в «Черновиках»` : 'Письмо отправлено',
            type: 'success',
            timeout: 4000,
        });
    }
    if (props.embedded) return emit('done');
    navigateTo(selectedDeal.value?.id && q.value.deal ? `/deals/${selectedDeal.value.id}` : '/mails');
}

function onSend(e: Event) {
    return submit(e.target as HTMLFormElement);
}

function onSchedule(at: string) {
    const form = document.getElementById('email-form') as HTMLFormElement | null;
    if (form) submit(form, at);
}

async function discardDraft() {
    await draft.discard();
    toast.show({message: 'Черновик удалён', type: 'success', timeout: 3000});
    if (props.embedded) return emit('done');
    navigateTo('/mails?folder=drafts');
}

/** «Переслать» (?forward=id): the letter, its subject with «Fwd:», its files chosen. */
async function loadForwarded(id: number, fileIds?: number[] | null) {
    const result = await promiseResult(mailService.get<Email>(id).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 5000});
    forwarded.value = result.value;
    forwardFileIds.value = fileIds ?? (result.value.files ?? []).map((f) => f.id);
    if (!emailSubject.value) {
        const subject = result.value.subject ?? '';
        emailSubject.value = /^(fwd?|пересл)\s*:/i.test(subject) ? subject : `Fwd: ${subject}`;
    }
}

/** A draft from «Черновики» (?draft=id): the form shows it, later changes are saved into it. */
async function loadDraft(id: number) {
    const result = await promiseResult(draftService.get<MailDraft>(id).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 5000});
    const saved = result.value;
    draftState.value = saved;
    draft.adopt(saved);
    for (const key of ['to', 'cc', 'bcc'] as Key[]) recepients[key] = [...(saved[key] ?? [])];
    showBcc.value = !!saved.bcc?.length;
    emailSubject.value = saved.subject ?? '';
    emailBody.value = saved.body ?? '';
    withSignature.value = saved.with_signature !== false;
    withQuote.value = saved.quote !== false;
    remindDays.value = saved.remind_days ?? null;
    replyToEmailId.value = saved.reply_to_email_id;
    if (saved.transporter_id) transporterId.value = String(saved.transporter_id);
    if (saved.deal_id) {
        const deal = await promiseResult(dealService.get(saved.deal_id).exec());
        if (deal.ok && deal.value) {
            selectedDeal.value = deal.value as Deal;
            deals.value = [deal.value as Deal];
        }
    }
    if (saved.forward_of_email_id) await loadForwarded(saved.forward_of_email_id, saved.forward_file_ids);
}

onMounted(async () => {
    const draftId = Number(q.value.draft);
    // the sender list first: a draft's own sender must not be replaced by the first of the list
    if (draftId) await loadDraft(draftId);
    run(transporterService.find().exec());
    runTemplates(templateService.find().exec());
    if (!draftId) {
        // /mails/new?to=a@b.uz&deal=12&subject=…: the form opened from a deal or a client card
        if (q.value.to) addAddresses('to', q.value.to);
        if (q.value.subject) emailSubject.value = String(q.value.subject);
        const dealId = Number(q.value.deal);
        if (dealId) {
            const result = await promiseResult(dealService.get(dealId).exec());
            if (result.ok && result.value) {
                selectedDeal.value = result.value as Deal;
                deals.value = [result.value as Deal];
            }
        }
        const forwardId = Number(q.value.forward);
        if (forwardId) await loadForwarded(forwardId);
    }
    // what is filled in so far is not a change of the user's: saving starts now
    await nextTick();
    draft.start();
});

</script>
