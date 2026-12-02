/**
 * How a card (company, contact, deal) is laid out for this browser: the left panel collapsed to a rail of tab
 * icons (the history takes the width) and the head of the card folded to one line. Remembered per kind of
 * card in localStorage (as PlannedTasks.vue does), nothing on the server.
 */
export type CardKind = "company" | "contact" | "deal";

function readFlag(key: string): boolean {
    try {
        return localStorage.getItem(key) === "1";
    } catch {
        return false;
    }
}

function writeFlag(key: string, value: boolean) {
    try {
        localStorage.setItem(key, value ? "1" : "0");
    } catch {
        // private mode: the choice lasts until the page is left
    }
}

export function useCardLayout(kind: CardKind) {
    const panelKey = `card.${kind}.panelCollapsed`;
    const headerKey = `card.${kind}.headerCollapsed`;
    const panelCollapsed = ref(false);
    const headerCollapsed = ref(false);

    onMounted(() => {
        panelCollapsed.value = readFlag(panelKey);
        headerCollapsed.value = readFlag(headerKey);
    });

    function togglePanel(value?: boolean) {
        panelCollapsed.value = typeof value === "boolean" ? value : !panelCollapsed.value;
        writeFlag(panelKey, panelCollapsed.value);
    }

    function toggleHeader(value?: boolean) {
        headerCollapsed.value = typeof value === "boolean" ? value : !headerCollapsed.value;
        writeFlag(headerKey, headerCollapsed.value);
    }

    return { panelCollapsed, headerCollapsed, togglePanel, toggleHeader };
}

/** Icons of the tabs of the cards, for the rail of a collapsed panel. */
export const TAB_ICONS: Record<string, string> = {
    general: "ph:info",
    main: "ph:info",
    requisites: "ph:bank",
    contacts: "ph:users",
    deals: "ph:handshake",
    files: "ph:files",
    recordings: "ph:phone",
    history: "ph:clock-counter-clockwise",
    ai: "ph:sparkle",
};

/**
 * Empty custom fields are hidden until «Ещё поля» is clicked: a field with a value, a required one and one the
 * user has typed into stay (so a field being cleared does not vanish under the cursor).
 */
export function useEmptyFields() {
    const expanded = ref(false);
    const touched = reactive(new Set<string>());
    const filled = (value: unknown) => String(value ?? "").trim() !== "";

    function isShown(key: string, value: unknown, required?: boolean) {
        return expanded.value || !!required || filled(value) || touched.has(key);
    }

    /** how many fields of the list are hidden now (or would be hidden again by «Скрыть пустые») */
    function emptyCount(items: { key: string; value: unknown; required?: boolean }[]) {
        return items.filter((i) => !i.required && !filled(i.value) && !touched.has(i.key)).length;
    }

    function touch(key: string) {
        touched.add(key);
    }

    return { expanded, isShown, emptyCount, touch };
}

/** Is this custom field the «Telegram» one (the messenger lookup fills it with @username)? The names as the API's
 *  TELEGRAM_FIELDS (src/messenger/contact-lookup.service.ts). */
const TELEGRAM_FIELDS = ["telegram", "телеграм", "телеграмм", "tg", "тг"];
export const isTelegramField = (field?: string | null) => TELEGRAM_FIELDS.includes(String(field ?? "").trim().toLowerCase());

/** t.me link of a Telegram value: «@name», «name» or a t.me link; null when it is not a user name. */
export function telegramLink(value?: string | null): string | null {
    const raw = String(value ?? "").trim();
    if (!raw) return null;
    const m = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{4,32})\/?$/.exec(raw) ?? /^@?([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(raw);
    return m ? `https://t.me/${m[1]}` : null;
}

/** wa.me link of a phone: the digits only. */
export function whatsappLink(phone?: string | null): string | null {
    const digits = String(phone ?? "").replace(/\D/g, "");
    return digits.length >= 9 ? `https://wa.me/${digits}` : null;
}
