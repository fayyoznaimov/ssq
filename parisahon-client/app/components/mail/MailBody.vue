<template>
    <div class="flex flex-col gap-2 min-w-0">
        <!-- pictures from the internet are held back for unknown senders: they tell the sender the letter was opened -->
        <div
            v-if="html && blocked"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted-100 px-3 py-2 text-xs text-muted-700 dark:bg-muted-700 dark:text-muted-200"
        >
            <Icon name="ph:image-broken" class="size-4 shrink-0" />
            <span>Картинки из интернета скрыты: по ним отправитель узнаёт, что письмо открыли.</span>
            <button type="button" class="font-medium text-primary-600 hover:underline dark:text-primary-300" @click="shown = true">Показать картинки</button>
            <button v-if="sender" type="button" class="text-primary-600 hover:underline dark:text-primary-300" @click="trustSender">
                Всегда показывать от {{ sender }}
            </button>
        </div>
        <!-- the letter as its own page: its design kept, sandboxed (no scripts), the height of its content -->
        <div v-if="html" class="rounded-md bg-white p-3 ring-1 ring-muted-200 dark:ring-muted-600 overflow-x-auto">
            <iframe
                ref="frame"
                :srcdoc="page"
                sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                referrerpolicy="no-referrer"
                title="Текст письма"
                class="block w-full border-0"
                :style="{ height: `${height}px` }"
                @load="onLoad"
            />
        </div>
        <div v-else class="text-muted-900 text-[15px] whitespace-pre-line break-words dark:text-white">{{ text }}</div>
    </div>
</template>

<script lang="ts" setup>
import { hasRemoteImages, letterDocument } from '~/utils/letterDocument';

const props = withDefaults(defineProps<{
    /** the letter's HTML as it came (cleaned here); none: `text` is shown */
    html?: string | null;
    text?: string | null;
    /** pictures of the letter itself (cid:) as data: URLs */
    inline?: Record<string, string>;
    /** show pictures from the internet at once (a client's letter, one we sent) */
    trusted?: boolean;
    /** the sender's address: «Всегда показывать от …» */
    sender?: string | null;
}>(), {
    html: null,
    text: '',
    inline: () => ({}),
    trusted: false,
    sender: null,
});

const TRUSTED_KEY = 'crm-mail-trusted-senders';

function trustedSenders(): string[] {
    try {
        return JSON.parse(localStorage.getItem(TRUSTED_KEY) ?? '[]');
    } catch {
        return [];
    }
}

const shown = ref(false);
const frame = ref<HTMLIFrameElement>();
const height = ref(120);
let observer: ResizeObserver | null = null;

const remote = computed(() => hasRemoteImages(props.html));
const senderTrusted = ref(false);
const images = computed(() => props.trusted || shown.value || senderTrusted.value);
const blocked = computed(() => remote.value && !images.value);
const page = computed(() => (props.html ? letterDocument(props.html, { images: images.value, inline: props.inline }) : ''));

function trustSender() {
    const address = String(props.sender ?? '').toLowerCase();
    if (!address) return;
    const list = [...new Set([...trustedSenders(), address])].slice(-500);
    localStorage.setItem(TRUSTED_KEY, JSON.stringify(list));
    senderTrusted.value = true;
}

function measure() {
    const doc = frame.value?.contentDocument;
    if (!doc?.documentElement) return;
    // the body's own height (the page's is never less than the frame, so the frame could not get lower)
    const content = Math.max(doc.body?.scrollHeight ?? 0, doc.body?.offsetHeight ?? 0);
    const next = Math.max(content || doc.documentElement.scrollHeight, 40) + 2;
    if (Math.abs(next - height.value) > 1) height.value = next;
}

let timers: ReturnType<typeof setTimeout>[] = [];

function onLoad() {
    observer?.disconnect();
    timers.forEach(clearTimeout);
    const doc = frame.value?.contentDocument;
    if (!doc?.documentElement || !frame.value) return;
    measure();
    // pictures and fonts load later and change the height; a narrower window makes the letter taller
    for (const img of [...doc.images]) img.addEventListener('load', measure);
    observer = new ResizeObserver(() => measure());
    observer.observe(frame.value);
    observer.observe(doc.documentElement);
    if (doc.body) observer.observe(doc.body);
    // the observer of the CRM's page may not see the frame's own document: measured again a few times
    timers = [150, 600, 1500, 4000].map((ms) => setTimeout(measure, ms));
}

watch(() => props.sender, (address) => {
    senderTrusted.value = !!address && trustedSenders().includes(String(address).toLowerCase());
}, { immediate: true });

// another letter in the same frame: held back again until asked
watch(() => props.html, () => { shown.value = false; });

onBeforeUnmount(() => {
    observer?.disconnect();
    timers.forEach(clearTimeout);
});
</script>
