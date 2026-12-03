/**
 * What a card (company, contact, deal) adds to the toolbar of the layout next to the name of the page: a line of
 * small text after the title («Старый клиент · сделок нет»; a deal: №, the stage chip, days in it, «ждёт ответа»)
 * and quick links on the right before the theme toggle (phone, e-mail, Telegram, WhatsApp, the next task). The
 * card used to have a second header of its own under the toolbar for these; the owner: «зачем это, сделай сверху».
 * The toolbar (components/tairo/TairoCollapseToolbar.vue, PageHeadSubtitle.vue, PageHeadLinks.vue) reads the
 * state; a page fills it with usePageHead(() => …) and it is cleared when the page is left.
 */
import type { WatchSource } from "vue";

export type PageHeadLink = {
    /** phone | email | telegram | whatsapp | task …: data-head-link of the element (local/checks/ui_check.py) */
    key: string;
    icon: string;
    label: string;
    /** tel:, mailto:, https://t.me/… — without one the item is plain text (the next task) */
    href?: string;
    /** opens in a new tab (a messenger) */
    external?: boolean;
    title?: string;
    /** text colour classes of the link (the messengers keep their colours) */
    color?: string;
};

export type PageHeadBadge = {
    key: string;
    text: string;
    icon?: string;
    title?: string;
    /** danger: red («клиент ждёт ответа»); default: muted */
    tone?: "danger" | "muted";
};

export type PageHead = {
    /** small text after the title; parts are joined with « · » */
    subtitle?: string;
    /** a deal: its stage as the coloured chip of the history (StageName) */
    stage?: { name: string; color?: string | null } | null;
    /** text after the chip («на этапе 3 дня») */
    stageNote?: string;
    badges?: PageHeadBadge[];
    links?: PageHeadLink[];
};

export function usePageHeadState() {
    return useState<PageHead | null>("pageHead", () => null);
}

/** A page: fill the toolbar from its data; the toolbar is emptied when the page is left. */
export function usePageHead(source: WatchSource<PageHead | null | undefined>) {
    const head = usePageHeadState();
    watch(source, (value) => {
        head.value = value ?? null;
    }, { immediate: true, deep: true });
    onBeforeUnmount(() => {
        head.value = null;
    });
    return head;
}

/** tel: takes the digits and «+» only */
export const telHref = (phone?: string | null) => {
    const digits = String(phone ?? "").replace(/[^\d+]/g, "");
    return digits ? `tel:${digits}` : undefined;
};
