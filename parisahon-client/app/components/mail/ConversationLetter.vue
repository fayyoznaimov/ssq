<template>
    <!-- One letter of a conversation, the way a mail service shows it: who (a round initial), when, to whom;
         its files over its text; the text with the letter's own design. Folded: one line of its text. -->
    <article class="min-w-0">
        <header
            class="flex items-start gap-3"
            :class="collapsible ? 'cursor-pointer' : ''"
            :title="collapsible ? (open ? 'Свернуть письмо' : 'Развернуть письмо') : undefined"
            @click="toggle"
        >
            <span
                class="mt-0.5 flex size-9 shrink-0 select-none items-center justify-center rounded-full text-sm font-semibold text-white"
                :style="{ backgroundColor: color }"
                aria-hidden="true"
            >{{ initial }}</span>
            <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span class="max-w-full truncate font-medium text-muted-900 dark:text-white">{{ name }}</span>
                    <span v-if="address && address !== name" class="max-w-full truncate text-xs text-muted-500 dark:text-muted-400">&lt;{{ address }}&gt;</span>
                    <span class="text-xs text-muted-500 dark:text-muted-400">{{ dateText }}</span>
                    <span v-if="letter.outgoing" class="rounded bg-muted-100 px-1 text-[11px] text-muted-600 dark:bg-muted-600 dark:text-muted-200">наше письмо</span>
                </div>
                <p v-if="open" class="break-words text-xs text-muted-500 dark:text-muted-400" @click.stop>
                    Кому: {{ shownTo.join(', ') || '—' }}
                    <button
                        v-if="hiddenTo > 0"
                        type="button"
                        class="underline decoration-dotted hover:text-primary-600 dark:hover:text-primary-300"
                        @click="allRecipients = true"
                    >и ещё {{ hiddenTo }} {{ recipientsWord(hiddenTo) }}</button>
                    <template v-if="allRecipients || !hiddenTo">
                        <template v-if="ccList.length"> · Копия: {{ ccList.join(', ') }}</template>
                        <template v-if="letter.bcc"> · Скрытая копия: {{ letter.bcc }}</template>
                    </template>
                </p>
                <p v-else class="line-clamp-1 break-words text-sm text-muted-600 dark:text-muted-300">{{ snippet || '(без текста)' }}</p>
            </div>
            <div class="flex shrink-0 items-center gap-1 text-muted-500 dark:text-muted-300" @click.stop>
                <Icon v-if="!open && letter.files?.length" name="ph:paperclip" class="size-4" />
                <slot name="actions" />
            </div>
        </header>

        <div v-if="open" class="mt-3 flex min-w-0 flex-col gap-3 sm:ms-12">
            <!-- the files of the letter over its text -->
            <div v-if="letter.files?.length" class="flex flex-col gap-1.5">
                <ul class="flex flex-wrap gap-2">
                    <li v-for="file of letter.files" :key="file.id ?? file.path" class="w-40">
                        <a
                            :href="fileUrl(file.path)"
                            target="_blank"
                            rel="noopener"
                            class="flex flex-col overflow-hidden rounded-md border border-muted-200 bg-white hover:border-primary-400 dark:border-muted-600 dark:bg-muted-800"
                            :title="file.name"
                        >
                            <img
                                v-if="isSmallImage(file)"
                                :src="fileUrl(file.path)"
                                loading="lazy"
                                alt=""
                                class="h-20 w-full bg-muted-100 object-cover dark:bg-muted-700"
                            >
                            <span v-else class="flex h-20 items-center justify-center bg-muted-50 dark:bg-muted-700">
                                <Icon :name="fileIcon(file.name)" class="size-9 text-muted-500 dark:text-muted-300" />
                            </span>
                            <span class="truncate px-2 pt-1 text-xs text-muted-900 dark:text-white">{{ file.name }}</span>
                            <span class="px-2 pb-1 text-[11px] text-muted-500 dark:text-muted-400">{{ sizeText(file.size) || 'открыть' }}</span>
                        </a>
                    </li>
                </ul>
                <p class="text-xs text-muted-500 dark:text-muted-400">
                    {{ letter.files.length }} {{ filesWord(letter.files.length) }}<template v-if="totalSize"> · {{ totalSize }}</template>
                </p>
            </div>

            <MailBody
                :html="view.html ? view.main : null"
                :text="view.main"
                :inline="pictures"
                :trusted="trusted || letter.outgoing"
                :sender="letter.outgoing ? null : letter.from"
            />
            <p v-if="noHtml" class="text-xs text-muted-500 dark:text-muted-400">
                Письмо большое, показан его текст.
                <NuxtLink :to="`/mails/${letter.id}`" class="text-primary-600 hover:underline dark:text-primary-300">Открыть с оформлением</NuxtLink>
            </p>

            <!-- the earlier letters quoted in this one: under «Вся переписка» when they are not in the CRM as letters -->
            <div v-if="view.quote">
                <template v-if="quoteAsHistory">
                    <p class="mb-2 mt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-500 dark:text-muted-400">Вся переписка</p>
                    <div class="border-l-2 border-muted-300 pl-3 dark:border-muted-500">
                        <MailBody :html="view.html ? view.quote : null" :text="view.quote" :inline="pictures" :trusted="trusted || letter.outgoing" :sender="letter.outgoing ? null : letter.from" />
                    </div>
                </template>
                <template v-else>
                    <button type="button" class="text-xs text-primary-600 hover:underline dark:text-primary-300" @click="showQuote = !showQuote">
                        {{ showQuote ? 'Скрыть цитату' : 'Показать цитату' }}
                    </button>
                    <div v-if="showQuote" class="mt-2 border-l-2 border-muted-300 pl-3 dark:border-muted-500">
                        <MailBody :html="view.html ? view.quote : null" :text="view.quote" :inline="pictures" :trusted="trusted || letter.outgoing" :sender="letter.outgoing ? null : letter.from" />
                    </div>
                </template>
            </div>
        </div>
    </article>
</template>

<script lang="ts" setup>
import MailBody from '~/components/mail/MailBody.vue';
import type { Email } from '~/types/mail';
import { letterParts, letterSnippet } from '~/utils/mailView';

const props = withDefaults(defineProps<{
    letter: Email;
    /** the header folds and unfolds the letter (the earlier letters of a conversation) */
    collapsible?: boolean;
    startOpen?: boolean;
    /** pictures from the internet shown at once (a client's letter, ours) */
    trusted?: boolean;
    /** the pictures of the letter itself (cid:) when the page has read them already; else read here */
    inline?: Record<string, string>;
    /** the quoted earlier letters shown open under «Вся переписка» (they are not in the CRM as letters) */
    quoteAsHistory?: boolean;
}>(), { collapsible: false, startOpen: true, trusted: false, inline: undefined, quoteAsHistory: false });

const mailService = useService('emails', { auth: true });

const open = ref(props.startOpen || !props.collapsible);
const showQuote = ref(false);
const allRecipients = ref(false);
const ownPictures = ref<Record<string, string>>({});
let picturesAsked = false;

const view = computed(() => letterParts(props.letter));
const snippet = computed(() => letterSnippet(props.letter, 200));
const pictures = computed(() => props.inline ?? ownPictures.value);
// the conversation comes without the HTML of a very big letter: its text is shown
const noHtml = computed(() => props.collapsible && props.letter.html === null && !view.value.html);

const address = computed(() => props.letter.from ?? '');
const name = computed(() => props.letter.from_name?.trim() || props.letter.sent_by?.username || address.value || 'Без отправителя');
const initial = computed(() => (name.value.replace(/^[^\p{L}\p{N}]+/u, '')[0] ?? '?').toUpperCase());

const COLORS = ['#3b82f6', '#f97316', '#10b981', '#8b5cf6', '#ef4444', '#0ea5e9', '#eab308', '#ec4899'];
const color = computed(() => {
    let sum = 0;
    for (const char of (address.value || name.value).toLowerCase()) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
    return COLORS[sum % COLORS.length];
});

const dateText = computed(() => {
    if (!props.letter.sent_at) return '';
    const date = new Date(props.letter.sent_at);
    if (Number.isNaN(date.getTime())) return '';
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return date.toLocaleString('ru', {
        day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit',
    });
});

const toList = computed(() => (props.letter.to ?? []).map((r) => r.value).filter(Boolean));
const ccList = computed(() => (props.letter.cc ?? []).map((r) => r.value).filter(Boolean));
const shownTo = computed(() => allRecipients.value ? toList.value : toList.value.slice(0, 2));
// the others in «Кому» and everybody in «Копия», as a mail service counts them
const hiddenTo = computed(() => allRecipients.value ? 0 : Math.max(0, toList.value.length - 2) + ccList.value.length + (props.letter.bcc ? 1 : 0));

function plural(n: number, one: string, few: string, many: string) {
    const last = n % 10;
    const tens = n % 100;
    if (last === 1 && tens !== 11) return one;
    if (last >= 2 && last <= 4 && (tens < 12 || tens > 14)) return few;
    return many;
}
const recipientsWord = (n: number) => plural(n, 'получатель', 'получателя', 'получателей');
const filesWord = (n: number) => plural(n, 'файл', 'файла', 'файлов');

function fileUrl(path: string) {
    return useApiUrl() + '/uploads/' + path;
}

function sizeText(size: unknown): string {
    const bytes = Number(size);
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
    return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1).replace('.', ',')} МБ`;
}

const totalSize = computed(() => sizeText((props.letter.files ?? []).reduce((sum, file) => sum + (Number(file.size) || 0), 0)));

/** A picture shown as itself: only a small one (a big photo is opened by a click, not loaded for a preview). */
function isSmallImage(file: { name?: string; size?: unknown }): boolean {
    const bytes = Number(file.size);
    return /\.(png|jpe?g|gif|webp)$/i.test(file.name ?? '') && Number.isFinite(bytes) && bytes > 0 && bytes <= 1_500_000;
}

function fileIcon(fileName?: string): string {
    switch ((fileName ?? '').split('.').pop()?.toLowerCase()) {
        case 'pdf': return 'ph:file-pdf';
        case 'doc': case 'docx': return 'ph:file-doc';
        case 'xls': case 'xlsx': case 'csv': return 'ph:file-xls';
        case 'ppt': case 'pptx': return 'ph:file-ppt';
        case 'zip': case 'rar': case '7z': return 'ph:file-zip';
        case 'png': case 'jpg': case 'jpeg': case 'gif': case 'webp': return 'ph:file-image';
        default: return 'ph:file';
    }
}

function toggle() {
    if (props.collapsible) open.value = !open.value;
}

/** The pictures inside the letter (cid:) are read from the mail server when the letter is first unfolded. */
async function loadPictures() {
    if (picturesAsked || props.inline !== undefined || !props.letter.id) return;
    if (!/\bcid:/i.test(props.letter.html || props.letter.body || '')) return;
    picturesAsked = true;
    const result = await promiseResult(mailService.getNested<Record<string, string>>(props.letter.id, 'inline').exec());
    if (result.ok) ownPictures.value = result.value ?? {};
}

watch(open, (now) => { if (now) loadPictures(); }, { immediate: true });
</script>
