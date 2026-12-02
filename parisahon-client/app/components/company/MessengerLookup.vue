<template>
    <!-- Next to the phone of a contact: Telegram / WhatsApp links when they are known, and «Найти в Telegram и
         WhatsApp» (POST /users/:id/messenger-lookup: the API looks the number up through a connected account,
         puts the photo and the «Telegram» field on the contact when they are empty, and says what it found) -->
    <div
        v-if="tgLink || waLink || canLookup || message"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
        data-messenger
    >
        <a
            v-if="tgLink"
            :href="tgLink"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1 text-sky-600 hover:underline dark:text-sky-400"
            title="Открыть в Telegram"
        >
            <Icon
                name="ph:telegram-logo"
                class="size-4"
            />{{ tgLabel }}
        </a>
        <a
            v-if="waLink"
            :href="waLink"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1 text-emerald-600 hover:underline dark:text-emerald-400"
            title="Открыть в WhatsApp"
        >
            <Icon
                name="ph:whatsapp-logo"
                class="size-4"
            />WhatsApp
        </a>
        <button
            v-if="canLookup"
            type="button"
            data-messenger-lookup
            class="inline-flex items-center gap-1 text-muted-500 underline-offset-2 hover:text-primary-500 hover:underline disabled:opacity-60 dark:text-muted-400"
            :disabled="busy"
            :title="`Найти по номеру ${phoneText}: фото, Telegram и WhatsApp`"
            @click="lookup"
        >
            <Icon
                :name="busy ? 'ph:circle-notch' : 'ph:magnifying-glass'"
                class="size-3.5"
                :class="busy ? 'animate-spin' : ''"
            />
            {{ busy ? "Ищу…" : result ? "Искать снова" : "Найти в Telegram и WhatsApp" }}
        </button>
        <span
            v-if="message"
            class="basis-full"
            :class="failed ? 'text-danger-500' : 'text-muted-500 dark:text-muted-400'"
            data-messenger-note
        >{{ message }}</span>
    </div>
</template>

<script setup lang="ts">
import { telegramLink, whatsappLink } from "~/components/company/cardLayout";
import { promiseResult } from "~/utils/result";

/** The answer of POST /users/:id/messenger-lookup (src/messenger/contact-lookup.service.ts of the API). */
export type MessengerLookupResult = {
    phone: string;
    avatar: string | null;
    telegram: { found: boolean; username: string | null; link: string | null };
    whatsapp: { found: boolean; link: string | null };
    checked_at: string;
    via: { telegram: string | null; whatsapp: string | null };
    note: string | null;
    /** answered from a recent lookup of the number, nothing was asked */
    cached?: boolean;
    /** what was written to the contact: avatar, tg_id, wa_id, telegram_field */
    updated?: string[];
};

const props = defineProps<{
    /** a saved contact (a new one cannot be looked up yet) */
    contactId?: number | null;
    phone?: string | null;
    /** the value of the «Telegram» field, when the contact has one */
    telegram?: string | null;
    /** the contact writes from WhatsApp (wa_id): the wa.me link is shown without a lookup */
    whatsapp?: boolean;
}>();
const emit = defineEmits<{ (e: "found", value: MessengerLookupResult): void }>();

const userService = useService("users", { auth: true });
const busy = ref(false);
const result = ref<MessengerLookupResult | null>(null);
const failed = ref(false);
const message = ref("");

const digits = computed(() => String(props.phone ?? "").replace(/\D/g, ""));
const phoneText = computed(() => String(props.phone ?? "").trim());
const canLookup = computed(() => !!props.contactId && digits.value.length >= 9);

const tgUsername = computed(() => {
    const found = result.value?.telegram;
    if (found?.found && found.username) return found.username.replace(/^@/, "");
    const own = String(props.telegram ?? "").trim();
    return telegramLink(own) ? own.replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\//, "").replace(/^@/, "").replace(/\/$/, "") : "";
});
const tgLink = computed(() => {
    const found = result.value?.telegram;
    if (found?.found && found.link) return found.link;
    return tgUsername.value ? `https://t.me/${tgUsername.value}` : null;
});
const tgLabel = computed(() => (tgUsername.value ? `@${tgUsername.value}` : "Telegram"));
const waLink = computed(() => {
    const found = result.value?.whatsapp;
    if (found?.found) return found.link || whatsappLink(result.value?.phone || props.phone);
    return props.whatsapp ? whatsappLink(props.phone) : null;
});

// another number in the field: the answer was about the old one
watch(digits, () => {
    result.value = null;
    message.value = "";
    failed.value = false;
});

async function lookup() {
    if (!canLookup.value || busy.value) return;
    busy.value = true;
    failed.value = false;
    message.value = "";
    // the saved phone of the contact is looked up (the API takes only the contact's own numbers);
    // «Искать снова» asks the messengers again instead of the answer kept for a few days
    const answer = await promiseResult(
        userService.post<MessengerLookupResult>(`${props.contactId}/messenger-lookup`, result.value ? { force: true } : {}).exec(),
    );
    busy.value = false;
    if (!answer.ok) {
        // 409 / 503: no Telegram / WhatsApp is connected to look through — a note, not an alarm
        const status = Number((answer.error as any)?.statusCode ?? 0);
        failed.value = status !== 409 && status !== 503;
        message.value = answer.error.message || "Не удалось проверить номер";
        return;
    }
    result.value = answer.value;
    const found = [answer.value.telegram?.found ? "Telegram" : "", answer.value.whatsapp?.found ? "WhatsApp" : ""].filter(Boolean);
    const parts = [
        found.length ? `Найден: ${found.join(" и ")}` : "В Telegram и WhatsApp не найден",
        answer.value.updated?.includes("avatar") ? "фото добавлено" : "",
        answer.value.note ?? "",
    ].filter(Boolean);
    message.value = parts.join(". ");
    emit("found", answer.value);
}
</script>
