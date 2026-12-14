/**
 * «Написать письмо» over the list of Mail (pages/mails/index.vue shows the window): a new letter, a forward
 * (`forward`), a draft opened again (`draft`, after «Отменить отправку» too), an address (`to`). The page
 * /mails/new stays for links from deals and clients.
 */
export function useMailCompose() {
    const state = useState<Record<string, string> | null>('mail-compose', () => null);
    // a new window each time (the form fills itself in when it is created)
    const key = useState<number>('mail-compose-key', () => 0);

    function open(params: Record<string, string | number | undefined | null> = {}) {
        const clean: Record<string, string> = {};
        for (const [name, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') clean[name] = String(value);
        key.value++;
        state.value = clean;
    }

    function close() {
        state.value = null;
    }

    return { state, key, open, close };
}
