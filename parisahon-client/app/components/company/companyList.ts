/**
 * The companies list (LISTS-U1): how its cells say «когда был последний контакт» and «что дальше», and the file
 * the selected rows are saved to. Shared by the list and by the quick view next to it.
 */
import type { Company } from "~/types/user";

export type ListAgent = { id: number; username: string };
export type ListTask = { id: number; label: string; start_time: string | null };

/** A row of GET /companies: the company with its numbers, who leads it, the last contact and the next task. */
export type CompanyRow = Company & {
    inn?: string | null;
    deal_count: number;
    live_time_value: number;
    agent: ListAgent | null;
    last_contact_at: string | null;
    last_contact_channel: "email" | "sms" | "telegram" | "whatsapp" | "call" | null;
    last_contact_outgoing: boolean | null;
    next_task: ListTask | null;
};

/** GET /companies/counters */
export type CompanyCounters = {
    all: number;
    mine: number;
    new: number;
    old: number;
    no_deals: number;
    no_contact: number;
    no_contact_days: number;
};

export const CHANNELS: Record<string, { icon: string; label: string }> = {
    email: { icon: "ph:envelope-simple", label: "письмо" },
    sms: { icon: "ph:chat-text", label: "SMS" },
    telegram: { icon: "ph:telegram-logo", label: "Telegram" },
    whatsapp: { icon: "ph:whatsapp-logo", label: "WhatsApp" },
    call: { icon: "ph:phone", label: "звонок" },
};

const DAY = 24 * 60 * 60 * 1000;
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const time = (date: Date) => date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const dayMonth = (date: Date, now: Date) => date.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
});

/** whole days between two dates by the calendar (yesterday 23:59 is one day ago) */
export function daysBetween(value: string | Date, now = new Date()): number {
    return Math.round((startOfDay(now) - startOfDay(new Date(value))) / DAY);
}

/** «сегодня 14:20», «вчера», «5 дн. назад», «12 нояб.»: a date in the past as a manager says it */
export function agoText(value: string | null | undefined, now = new Date()): string {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const days = daysBetween(date, now);
    if (days <= 0) return `сегодня ${time(date)}`;
    if (days === 1) return "вчера";
    if (days < 31) return `${days} дн. назад`;
    return dayMonth(date, now);
}

/** «сегодня 10:00», «завтра 10:00», «через 3 дн.», «просрочена 2 дн.»: the day a task is due */
export function dueText(value: string | null | undefined, now = new Date()): string {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const days = -daysBetween(date, now);
    if (days < 0) return `просрочена ${-days} дн.`;
    if (days === 0) return date.getTime() < now.getTime() ? `просрочена, ${time(date)}` : `сегодня ${time(date)}`;
    if (days === 1) return `завтра ${time(date)}`;
    if (days < 15) return `через ${days} дн.`;
    return dayMonth(date, now);
}

export const isOverdue = (value: string | null | undefined, now = new Date()) =>
    !!value && new Date(value).getTime() < now.getTime();

/** the value of an extra field of a row by the name of the field («Страна», «Город») */
export function fillerValue(company: Company, field: string): string {
    const wanted = field.trim().toLowerCase();
    const found = (company.company_fillers ?? []).find((f: any) => String(f.filler?.field ?? "").trim().toLowerCase() === wanted);
    return String((found as any)?.value ?? "").trim();
}

/** «Узбекистан, Коканд» under the name: where the client is */
export function placeText(company: Company): string {
    return [fillerValue(company, "Страна"), fillerValue(company, "Город")].filter(Boolean).join(", ");
}

/**
 * The rows as a file Excel opens: CSV with «;» and a BOM (Excel of a Russian Windows reads it as a table
 * with Cyrillic at once). A value that starts as a formula is written as text.
 */
export function downloadCsv(name: string, header: string[], rows: (string | number | null | undefined)[][]) {
    const cell = (value: string | number | null | undefined) => {
        let text = value === null || value === undefined ? "" : String(value);
        const formula = /^[=@\t\r]/.test(text) || (/^[+\-]/.test(text) && !/^[+\-][\d\s().,\-]*$/.test(text));
        if (formula && typeof value !== "number") text = `'${text}`;
        return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = [header, ...rows].map((row) => row.map(cell).join(";"));
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
