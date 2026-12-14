import type { DraftFile, MailDraft } from '~/types/mail';
import { promiseResult } from '~/utils/result';

/** What a form holds of the letter being written (the fields of POST /emails/drafts). */
export type DraftFields = {
    transporter_id?: string | number | null;
    to?: string[];
    cc?: string[];
    bcc?: string[];
    subject?: string;
    body?: string;
    deal_id?: number | null;
    reply_to_email_id?: number | null;
    forward_of_email_id?: number | null;
    forward_file_ids?: number[] | null;
    with_signature?: boolean;
    quote?: boolean;
    remind_days?: number | null;
};

/** The editor of the form: the files chosen and not saved yet (components/common/Editor.vue). */
type FilesHolder = { takeFiles: () => File[]; putBack: (files: File[]) => void } | undefined | null;

/**
 * «Черновики»: the letter being written is saved by itself a few seconds after a change and when the form is
 * left (Mail.ru does the same), with the files attached so far. Sending it with `draft_id` takes its files
 * and removes it; «Удалить черновик» removes it at once.
 */
export function useMailDraft(
    collect: () => DraftFields,
    editor: Ref<FilesHolder>,
    options: { delayMs?: number; meaningful?: (fields: DraftFields) => boolean } = {},
) {
    const delayMs = options.delayMs ?? 2500;
    const draftService = useService('emails/drafts', { auth: true });
    const draftId = ref<number | null>(null);
    const files = ref<DraftFile[]>([]);
    const savedAt = ref<Date | null>(null);
    const saving = ref(false);
    const failed = ref('');
    // nothing is saved while the form is filled from a draft or a letter (and after it was sent)
    const paused = ref(true);
    let dirty = false;
    // the form as it was filled in (from a letter, a link, a draft): no change of the user's yet
    let baseline = '';
    const snapshot = (fields: DraftFields) => JSON.stringify({ ...fields, transporter_id: null });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running: Promise<void> | null = null;

    // what makes a new letter worth keeping (a reply: only what the user wrote, its subject is filled in)
    function hasContent(fields: DraftFields): boolean {
        if (options.meaningful) return options.meaningful(fields);
        return !!(textOf(fields.body) || fields.subject?.trim() || fields.to?.length || fields.cc?.length || fields.bcc?.length);
    }

    /** A change in the form: saved a moment later. */
    function touch() {
        if (paused.value) return;
        dirty = true;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { save(); }, delayMs);
    }

    async function save(): Promise<void> {
        if (timer) { clearTimeout(timer); timer = null; }
        if (running) await running;
        if (paused.value) return;
        const fields = collect();
        const fresh = editor.value?.takeFiles() ?? [];
        if (!dirty && !fresh.length) return;
        // an empty new letter, or one as it was filled in, is not a draft
        if (!draftId.value && !fresh.length && (!hasContent(fields) || snapshot(fields) === baseline)) {
            dirty = false;
            return;
        }
        dirty = false;
        running = (async () => {
            saving.value = true;
            const form = new FormData();
            if (draftId.value) form.append('id', String(draftId.value));
            if (fields.transporter_id) form.append('transporter_id', String(fields.transporter_id));
            for (const key of ['to', 'cc', 'bcc'] as const) {
                for (const address of fields[key] ?? []) form.append(`${key}[]`, address);
            }
            form.append('subject', fields.subject ?? '');
            form.append('body', fields.body ?? '');
            if (fields.deal_id) form.append('deal_id', String(fields.deal_id));
            if (fields.reply_to_email_id) form.append('reply_to_email_id', String(fields.reply_to_email_id));
            if (fields.forward_of_email_id) form.append('forward_of_email_id', String(fields.forward_of_email_id));
            if (fields.forward_file_ids) form.append('forward_file_ids', fields.forward_file_ids.join(','));
            form.append('with_signature', fields.with_signature === false ? 'false' : 'true');
            form.append('quote', fields.quote === false ? 'false' : 'true');
            if (fields.remind_days) form.append('remind_days', String(fields.remind_days));
            for (const file of fresh) form.append('files', file);
            const result = await promiseResult(draftService.create<MailDraft>(form).exec());
            saving.value = false;
            if (!result.ok) {
                failed.value = result.error.message;
                // the files go back into the form, so they are sent or saved next time
                if (fresh.length) editor.value?.putBack(fresh);
                dirty = true;
                return;
            }
            failed.value = '';
            draftId.value = result.value.id;
            files.value = result.value.files ?? [];
            savedAt.value = new Date();
        })();
        await running;
        running = null;
    }

    /** A draft opened again: the form shows it, later changes are saved into it. */
    function adopt(draft: MailDraft) {
        draftId.value = draft.id;
        files.value = draft.files ?? [];
        savedAt.value = draft.updated_at ? new Date(draft.updated_at) : null;
    }

    async function removeFile(fileId: string) {
        if (!draftId.value) return;
        const result = await promiseResult(draftService.remove<MailDraft>(`${draftId.value}/files/${fileId}`).exec());
        if (result.ok) files.value = result.value.files ?? [];
        else failed.value = result.error.message;
    }

    /** «Удалить черновик»: the draft and its files go. */
    async function discard() {
        if (timer) { clearTimeout(timer); timer = null; }
        paused.value = true;
        dirty = false;
        if (draftId.value) await promiseResult(draftService.remove(draftId.value).exec());
        draftId.value = null;
        files.value = [];
        savedAt.value = null;
    }

    /** The form starts saving changes (after it was filled). */
    function start() {
        if (!paused.value) return;
        baseline = snapshot(collect());
        paused.value = false;
    }

    /**
     * Before sending: a save under way is finished (its files are in the draft then, or back in the form)
     * and nothing more is saved, so the letter sent with `draft_id` has all its files once.
     */
    async function settle() {
        if (timer) { clearTimeout(timer); timer = null; }
        paused.value = true;
        if (running) await running;
    }

    /** The sending failed: the form saves its changes again. */
    function resume() {
        paused.value = false;
        dirty = true;
        touch();
    }

    /** The letter was sent (the server removed the draft): nothing more is saved. */
    function sent() {
        if (timer) { clearTimeout(timer); timer = null; }
        paused.value = true;
        dirty = false;
        draftId.value = null;
        files.value = [];
    }

    // the form is left: what was written is kept
    onBeforeUnmount(() => {
        if (dirty && !paused.value) save();
    });

    return { draftId, files, savedAt, saving, failed, paused, touch, save, adopt, removeFile, discard, sent, start, settle, resume };
}

/** The words of an HTML text (is anything written?). */
export function textOf(html?: string | null): string {
    return String(html ?? '').replace(/<[^>]*>|&nbsp;/g, '').trim();
}
