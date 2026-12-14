type Recepient = {
    id: number;
    value: string;
}

type Attachment = {
    id: number;
    name: string;
    path: string;
}

export type Email = {
    id: number;
    email_id: string;
    from: string;
    subject: string;
    body: string;
    sent_at: string;
    to: Recepient[];
    cc: Recepient[];
    files: Attachment[];
    outgoing: boolean;
    read: boolean;
    message_id?: string | null;
    // The staff member who sent the email from the CRM (outgoing only)
    sent_by?: { id: number; username: string } | null;
    // the sender's display name, the thread (Message-IDs it answers)
    from_name?: string | null;
    in_reply_to?: string | null;
    // the HTML part of a received letter (only when one letter is opened)
    html?: string | null;
    is_spam?: boolean;
    deleted_at?: string | null;
    // the deals whose history the letter is in, those the user may see
    deals?: MailDeal[];
    // the contact / company of the sender, or of the recipients of a letter we sent
    client?: MailClient;
    // the Bcc of a letter sent from the CRM (comma separated)
    bcc?: string | null;
    // «Архив»
    archived?: boolean;
    // the user's own folders the letter is in (one letter opened)
    folders?: { id: number; name: string }[];
    // the list by conversations (GET /emails?threads=true): the letters of the whole conversation, its letters
    // in this list, unread while any of them is
    thread_count?: number;
    thread_ids?: number[];
    thread_unread?: boolean;
    // «Отмечено флажком» (the user's own), «Ответственный», «Напомнить, если не ответят» (the user's own reminder)
    flagged?: boolean;
    responsible?: { id: number; username: string } | null;
    remind_at?: string | null;
    sanitized: {
        body: string;
        snippet: string;
    }
} 

export type MailDeal = {
    id: number;
    label: string;
    display_id: number;
    stage: string | null;
    stage_color: string | null;
    closed: boolean;
}

export type MailClient = {
    contact: { id: number; username: string } | null;
    company: { id: number; name: string } | null;
}

/** GET /emails/sync-status, and `sync` of GET /emails/sync */
export type MailSyncStatus = {
    ok: boolean;
    running: boolean;
    // the mailboxes read: the shared one of the server settings (id 0), if any, and the employees' (MAIL-R1)
    accounts?: { id: number; address: string }[];
    last_run_at: string | null;
    last_success_at: string | null;
    // account: the address of the mailbox; mailbox '*' = the whole mailbox
    errors: { account?: string; mailbox: string; message: string }[];
    failing: { mailbox: string; uid: number; attempts: number; error: string }[];
    skipped: { mailbox: string; uid: number; subject: string | null; error: string; at: string }[];
}

/** POST /emails/deals */
export type DealFromLetters = {
    address: string;
    deal: { id: number; label: string; display_id: number };
    contact: { id: number; username: string };
    created_contact: boolean;
    letters: number;
}

export type Transporter = {
    id: number;
    email: string;
    created_at: string;
    // the mail server accepted the address and password (saved after the check)
    verified_at?: string | null;
    // the admin's list of everybody's mailboxes (GET /emails/transporters?all=true)
    created_by?: { id: number; username: string; email: string } | null;
}

export type Template = {
    id: number;
    template_body: string;
    name: string;
    subject: string;
}

export type Signature = {
    user_id: number;
    username: string;
    sign: string;
}

/** A file saved with a draft (it lies on the API's disk till the letter is sent). */
export type DraftFile = {
    id: string;
    name: string;
    size: number;
    type: string;
}

/** «Черновики»: a draft, or a letter set to go later (status scheduled; failed: see error). */
export type MailDraft = {
    id: number;
    transporter_id: number | null;
    to: string[] | null;
    cc: string[] | null;
    bcc: string[] | null;
    subject: string;
    body: string;
    deal_id: number | null;
    reply_to_email_id: number | null;
    forward_of_email_id: number | null;
    forward_file_ids: number[] | null;
    with_signature: boolean;
    quote: boolean;
    files: DraftFile[];
    send_at: string | null;
    status: 'draft' | 'scheduled' | 'sending' | 'failed';
    remind_days?: number | null;
    error: string | null;
    created_at: string;
    updated_at: string;
}

/** «Мои папки» */
export type MailFolder = {
    id: number;
    name: string;
    count: number;
}


/** GET /emails/counters: the numbers beside the folders */
export type MailCounters = {
    inbox: number;
    spam: number;
    flagged: number;
    responsible: number;
};
