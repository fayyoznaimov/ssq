import { edgesParam, type TaskCounters } from '~/components/task/taskDays';

/**
 * The number at «Задачи» in the menu: my open tasks overdue and for today (as Bitrix24's counters).
 * One cheap request (GET /tasks/counters?mine=true) at start, on live changes of tasks and every 5 minutes
 * (a task becomes overdue with time); the task pages call refresh() after a change.
 */
export function useTaskBadge() {
    const badge = useState<{ overdue: number; today: number } | null>('task-badge', () => null);
    const service = useService('tasks/counters', { auth: true });

    async function refresh() {
        try {
            const counters = await service.find<TaskCounters>({ mine: true, edges: edgesParam() }).exec();
            badge.value = { overdue: Number(counters.overdue ?? 0), today: Number(counters.today ?? 0) };
        } catch {
            // an older API or no right: no number
        }
    }

    return { badge, refresh };
}
