import { promiseResult } from '~/utils/result';

/** The seconds a sent letter waits and can be taken back («Отменить отправку»), as a mail service does. */
export const UNDO_SECONDS = 20;

type Pending = { draftId: number; until: number; subject: string };

/**
 * «Отменить отправку»: a letter sent from Mail waits UNDO_SECONDS on the server (as one set to go later);
 * components/mail/UndoSendBar.vue shows the countdown and «Отменить», which makes it a draft again.
 */
export function useUndoSend() {
    const pending = useState<Pending | null>('mail-undo-send', () => null);
    const draftService = useService('emails/drafts', { auth: true });

    /** The answer of POST /emails with undo_seconds: { scheduled, draft }. */
    function started(answer: unknown, subject: string): boolean {
        const draft = (answer as { scheduled?: boolean; draft?: { id: number; send_at: string | null } })?.draft;
        if (!(answer as { scheduled?: boolean })?.scheduled || !draft?.id) return false;
        pending.value = { draftId: draft.id, until: draft.send_at ? new Date(draft.send_at).getTime() : Date.now() + UNDO_SECONDS * 1000, subject };
        return true;
    }

    /** The letter back as a draft: its id; null when it is gone already (the message says why). */
    async function cancel(): Promise<{ id: number | null; error?: string }> {
        const current = pending.value;
        if (!current) return { id: null };
        const result = await promiseResult(draftService.post(`${current.draftId}/cancel`, {}).exec());
        pending.value = null;
        if (!result.ok) return { id: null, error: result.error.message };
        return { id: current.draftId };
    }

    function clear() {
        pending.value = null;
    }

    return { pending, started, cancel, clear };
}
