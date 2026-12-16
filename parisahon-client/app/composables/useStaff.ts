/**
 * The live staff accounts (GET /users/staff), loaded once per page visit and shared: the «Ответственный»
 * pickers of the cards and «Назначить менеджера» of the lists use the same list.
 */
export type StaffPerson = { id: number; username: string; role?: string; group?: { id: number; name: string } | null };

export function useStaff() {
    const staff = useState<StaffPerson[]>('staff-people', () => []);
    const loading = useState<boolean>('staff-people-loading', () => false);
    const userService = useService('users', { auth: true });

    async function load(force = false) {
        if (loading.value || (staff.value.length && !force)) return;
        loading.value = true;
        try {
            const result: any = await userService.get('staff').exec();
            const rows: StaffPerson[] = Array.isArray(result) ? result : result?.data ?? [];
            staff.value = rows
                .filter((person) => person && person.role !== 'ctr_agent')
                .map((person) => ({ id: person.id, username: person.username, role: person.role, group: person.group ?? null }))
                .sort((a, b) => String(a.username).localeCompare(String(b.username), 'ru'));
        } catch {
            // the picker stays empty; the card still saves
        } finally {
            loading.value = false;
        }
    }

    return { staff, loading, load };
}
