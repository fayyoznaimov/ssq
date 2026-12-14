<template>
    <!-- «Отменить отправку»: the letter just sent waits a few seconds on the server -->
    <Transition name="fade">
        <div
            v-if="pending || done"
            class="fixed bottom-4 left-1/2 z-[10001] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg bg-muted-900 px-4 py-3 text-sm text-white shadow-xl dark:bg-muted-100 dark:text-muted-900"
            role="status"
        >
            <template v-if="pending">
                <Icon name="ph:paper-plane-tilt" class="size-5 shrink-0" />
                <span class="min-w-0 truncate">
                    Письмо отправится через {{ left }} с<span v-if="pending.subject" class="opacity-70"> · {{ pending.subject }}</span>
                </span>
                <button
                    type="button"
                    class="shrink-0 font-semibold text-primary-300 hover:underline dark:text-primary-700"
                    :disabled="busy"
                    @click="onCancel"
                >Отменить</button>
            </template>
            <template v-else>
                <Icon name="ph:check-circle" class="size-5 shrink-0" />
                <span>Письмо отправлено</span>
            </template>
        </div>
    </Transition>
</template>

<script lang="ts" setup>
import { useMailCompose } from '~/composables/useMailCompose';
import { useUndoSend } from '~/composables/useUndoSend';

const { pending, cancel, clear } = useUndoSend();
const compose = useMailCompose();
const route = useRoute();
const toast = useToast('GlobalToast');
const now = ref(Date.now());
const done = ref(false);
const busy = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;
let doneTimer: ReturnType<typeof setTimeout> | null = null;

const left = computed(() => Math.max(0, Math.ceil(((pending.value?.until ?? 0) - now.value) / 1000)));

watch(left, (seconds) => {
    if (!pending.value || seconds > 0) return;
    clear();
    done.value = true;
    if (doneTimer) clearTimeout(doneTimer);
    doneTimer = setTimeout(() => { done.value = false; }, 3000);
});

watch(pending, (value) => { if (value) done.value = false; });

async function onCancel() {
    busy.value = true;
    const result = await cancel();
    busy.value = false;
    if (!result.id) return toast.show({ message: result.error ?? 'Письмо уже отправлено', type: 'error', timeout: 4000 });
    toast.show({ message: 'Отправка отменена: письмо снова в черновике', type: 'success', timeout: 3000 });
    // the list of Mail opens it in its window; elsewhere (a deal) the page of the new letter
    if (route.path === '/mails' || /^\/mails\/\d+$/.test(route.path)) compose.open({ draft: result.id });
    else navigateTo(`/mails/new?draft=${result.id}`);
}

onMounted(() => {
    timer = setInterval(() => { now.value = Date.now(); }, 250);
});

onBeforeUnmount(() => {
    if (timer) clearInterval(timer);
    if (doneTimer) clearTimeout(doneTimer);
});
</script>
