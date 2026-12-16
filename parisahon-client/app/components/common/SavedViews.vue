<script lang="ts">
/**
 * «Мои фильтры» of a list: the user's own named filter sets (API /saved-views, at most 30 per list), one of them
 * optionally «по умолчанию». The control never reads the page's filters: it saves what `current()` returns and gives
 * it back through `apply`. A list uses it as
 *
 *   <SavedViews page="companies" :current="filterState" @apply="restoreFilters" />
 *
 * and, to start with its default set when it is opened without filters in the address, in its setup
 *   const loadDefaultView = useDefaultSavedView('companies');
 * and on mount `const view = await loadDefaultView()` (null: none, or the request failed) before its first load.
 * The page's lookup and the control's own list share one request.
 */
import { useService } from '~/composables/useService';

export type SavedView = {
    id: number;
    page: string;
    name: string;
    payload: Record<string, unknown>;
    is_default: boolean;
    created_at: string;
};

type Service = ReturnType<typeof useService>;

// a list asked for by the page and by the control at the same time is asked once
const pending = new Map<string, Promise<SavedView[]>>();

function fetchViews(service: Service, page: string): Promise<SavedView[]> {
    const known = pending.get(page);
    if (known) return known;
    const request = service.find<SavedView[]>({ page }).exec();
    pending.set(page, request);
    const forget = () => {
        if (pending.get(page) === request) pending.delete(page);
    };
    request.then(forget, forget);
    return request;
}

/** In a list page's setup: a function that finds the user's default set of the list (null: none or no answer). */
export function useDefaultSavedView(page: string): () => Promise<SavedView | null> {
    const service = useService('saved-views', { auth: true });
    return async () => {
        try {
            return (await fetchViews(service, page)).find((view) => view.is_default) ?? null;
        } catch {
            return null;
        }
    };
}
</script>

<script lang="ts" setup>
import { onClickOutside, onKeyStroke, useEventListener, useMediaQuery } from '@vueuse/core';
import type { PropType } from 'vue';

const MAX_VIEWS = 30;
// the small icon buttons of a set (default, rename, delete) and of the rename form
const iconButton = 'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-400 transition-colors hover:bg-muted-100 hover:text-muted-700 disabled:opacity-50 dark:hover:bg-muted-700 dark:hover:text-muted-100';

const props = defineProps({
    // the list (the API's allow-list): deals, companies, contacts, tasks
    page: { type: String, required: true },
    // the page's filter state, serialisable as JSON: saved as it is, given back by `apply`
    current: { type: Function as PropType<() => Record<string, unknown>>, required: true },
    // nothing is filtered («Сохранить текущие…» is off); by default: current() has no keys
    isEmpty: { type: Boolean, default: undefined },
});
const emit = defineEmits<{ apply: [payload: Record<string, unknown>] }>();

const service = useService('saved-views', { auth: true });
const toast = useToast('GlobalToast');
const isPhone = useMediaQuery('(max-width: 639px)');

const views = ref<SavedView[]>([]);
const loaded = ref(false);
const loading = ref(false);
const loadError = ref('');
// the message of the last action that failed (shown in the panel)
const error = ref('');
// the set an action is running on
const busy = ref<number | null>(null);

const open = ref(false);
const buttonRef = ref<HTMLElement>();
const panelRef = ref<HTMLElement>();
const place = ref({ top: 0, left: 0, maxHeight: 420 });

// «Сохранить текущие…»: the name and «по умолчанию» of the new set
const naming = ref(false);
const newName = ref('');
const newDefault = ref(false);
const saving = ref(false);
// the set being renamed / asked «Удалить?»
const renaming = ref<number | null>(null);
const renameText = ref('');
const deleting = ref<number | null>(null);

/** JSON with the keys of every object sorted: two states that differ only in key order are the same */
function stableKey(value: unknown): string {
    return JSON.stringify(value ?? {}, (_key, item) =>
        item && typeof item === 'object' && !Array.isArray(item)
            ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
            : item,
    );
}

const sortViews = (items: SavedView[]) =>
    [...items].sort((a, b) => a.name.localeCompare(b.name, 'ru', { sensitivity: 'base' }) || a.id - b.id);

const cleanName = (text: string) => text.replace(/\s+/g, ' ').trim();

const empty = computed(() => props.isEmpty ?? Object.keys(props.current() ?? {}).length === 0);
const full = computed(() => views.value.length >= MAX_VIEWS);
// the set whose filters are on the page now (its name is on the button)
const active = computed<SavedView | null>(() => {
    if (empty.value || !views.value.length) return null;
    const now = stableKey(props.current());
    return views.value.find((view) => stableKey(view.payload) === now) ?? null;
});

async function load() {
    loading.value = true;
    loadError.value = '';
    try {
        views.value = sortViews(await fetchViews(service, props.page));
        loaded.value = true;
    } catch (e: any) {
        loadError.value = e?.message || 'ошибка запроса';
    } finally {
        loading.value = false;
    }
}

function measure() {
    const box = buttonRef.value?.getBoundingClientRect();
    if (!box) return;
    const top = Math.round(box.bottom + 8);
    place.value = {
        top,
        // under the button, kept inside the window (the panel is 20rem wide)
        left: Math.max(8, Math.min(Math.round(box.left), window.innerWidth - 320 - 8)),
        maxHeight: Math.max(220, window.innerHeight - top - 16),
    };
}

function resetActions() {
    naming.value = false;
    renaming.value = null;
    deleting.value = null;
    error.value = '';
}

function toggleOpen() {
    if (open.value) {
        open.value = false;
        return;
    }
    resetActions();
    measure();
    open.value = true;
    // another tab may have changed the sets: read them again (the old ones stay on the screen meanwhile)
    load();
}

function apply(view: SavedView) {
    // a copy: the page may keep and change what it gets
    emit('apply', JSON.parse(JSON.stringify(view.payload ?? {})));
    open.value = false;
}

function focusIn(selector: string) {
    nextTick(() => panelRef.value?.querySelector<HTMLInputElement>(selector)?.focus());
}

function startNaming() {
    if (empty.value || full.value) return;
    resetActions();
    naming.value = true;
    newName.value = '';
    newDefault.value = false;
    focusIn('[data-saved-view-name]');
}

function startRename(view: SavedView) {
    resetActions();
    renaming.value = view.id;
    renameText.value = view.name;
    focusIn('[data-saved-view-rename-input]');
}

function startDelete(view: SavedView) {
    resetActions();
    deleting.value = view.id;
}

/** a set changed on the server: the copy in the list, one default per list */
function put(view: SavedView) {
    const rest = views.value.filter((item) => item.id !== view.id);
    if (view.is_default) for (const item of rest) item.is_default = false;
    views.value = sortViews([...rest, view]);
}

async function save() {
    const name = cleanName(newName.value);
    if (!name || saving.value) return;
    saving.value = true;
    error.value = '';
    const result = await promiseResult(service.create<SavedView>({
        page: props.page,
        name,
        payload: props.current(),
        is_default: newDefault.value,
    }).exec());
    saving.value = false;
    if (!result.ok) {
        error.value = result.error.message;
        return;
    }
    put(result.value);
    naming.value = false;
    toast.show({ message: `Фильтр «${result.value.name}» сохранён`, timeout: 3000 });
}

async function rename(view: SavedView) {
    const name = cleanName(renameText.value);
    if (!name) {
        error.value = 'Введите название фильтра';
        return;
    }
    if (name === view.name) {
        renaming.value = null;
        return;
    }
    busy.value = view.id;
    error.value = '';
    const result = await promiseResult(service.patch<SavedView>(view.id, { name }).exec());
    busy.value = null;
    if (!result.ok) {
        error.value = result.error.message;
        return;
    }
    put(result.value);
    renaming.value = null;
}

async function toggleDefault(view: SavedView) {
    if (busy.value) return;
    resetActions();
    busy.value = view.id;
    const result = await promiseResult(service.patch<SavedView>(view.id, { is_default: !view.is_default }).exec());
    busy.value = null;
    if (!result.ok) {
        error.value = result.error.message;
        return;
    }
    put(result.value);
}

async function remove(view: SavedView) {
    busy.value = view.id;
    error.value = '';
    const result = await promiseResult(service.remove(view.id).exec());
    busy.value = null;
    // 404: it is gone already (another tab)
    if (!result.ok && (result.error as any)?.statusCode !== 404) {
        error.value = result.error.message;
        return;
    }
    views.value = views.value.filter((item) => item.id !== view.id);
    deleting.value = null;
}

onMounted(load);
watch(() => props.page, () => {
    views.value = [];
    loaded.value = false;
    load();
});

onClickOutside(panelRef, (e) => {
    if (buttonRef.value?.contains(e.target as Node)) return;
    open.value = false;
});
// Escape: the name or the question first, then the panel
onKeyStroke('Escape', () => {
    if (!open.value) return;
    if (naming.value || renaming.value !== null || deleting.value !== null) resetActions();
    else open.value = false;
});
// the panel follows its button when the page scrolls or the window changes
useEventListener(window, 'resize', () => open.value && measure());
useEventListener(window, 'scroll', () => open.value && measure(), { capture: true, passive: true });
</script>

<template>
    <div class="inline-flex" data-saved-views :data-page="props.page">
        <span ref="buttonRef" class="inline-flex">
            <BaseButton
                :aria-expanded="open"
                aria-haspopup="true"
                :title="active ? `Применён фильтр «${active.name}»` : 'Сохранённые наборы фильтров списка'"
                data-saved-views-toggle
                @click="toggleOpen"
            >
                <Icon
                    :name="active ? 'ph:bookmark-simple-fill' : 'ph:bookmark-simple'"
                    class="me-1.5 size-4 shrink-0"
                    :class="active ? 'text-primary-500' : ''"
                />
                <span class="max-w-[11rem] truncate" data-saved-views-label>{{ active ? active.name : 'Мои фильтры' }}</span>
                <Icon name="ph:caret-down" class="ms-1 size-3.5 shrink-0 transition-transform" :class="open ? 'rotate-180' : ''" />
            </BaseButton>
        </span>
        <Teleport to="body">
            <Transition
                enter-active-class="transition duration-150 ease-out"
                enter-from-class="translate-y-1 opacity-0"
                enter-to-class="translate-y-0 opacity-100"
                leave-active-class="transition duration-100 ease-in"
                leave-from-class="opacity-100"
                leave-to-class="opacity-0"
            >
                <div
                    v-if="open"
                    ref="panelRef"
                    data-saved-views-panel
                    role="dialog"
                    aria-label="Мои фильтры"
                    class="fixed z-50 flex flex-col rounded-lg border border-muted-200 bg-white shadow-xl shadow-muted-300/30 dark:border-muted-700 dark:bg-muted-800 dark:shadow-muted-800/20"
                    :class="isPhone ? 'inset-x-4' : 'w-80'"
                    :style="{
                        top: `${place.top}px`,
                        left: isPhone ? undefined : `${place.left}px`,
                        maxHeight: `${place.maxHeight}px`,
                    }"
                >
                    <div class="flex items-center justify-between gap-2 border-b border-muted-200 px-4 py-2.5 dark:border-muted-700">
                        <span class="text-sm font-medium text-muted-800 dark:text-muted-100">Мои фильтры</span>
                        <span v-if="views.length" class="text-xs text-muted-400">{{ views.length }} из {{ MAX_VIEWS }}</span>
                    </div>

                    <div class="min-h-0 flex-1 overflow-y-auto py-1">
                        <p v-if="!loaded && loading" class="px-4 py-3 text-sm text-muted-400">Загрузка…</p>
                        <p v-else-if="!loaded && loadError" class="px-4 py-3 text-sm text-rose-600 dark:text-rose-400">
                            Не удалось загрузить: {{ loadError }}.
                            <button type="button" class="underline" @click="load">Повторить</button>
                        </p>
                        <p v-else-if="!views.length" class="px-4 py-3 text-sm text-muted-500 dark:text-muted-400">
                            Сохранённых фильтров пока нет. Задайте фильтры списка и нажмите «Сохранить текущие…».
                        </p>
                        <ul v-else class="flex flex-col">
                            <li
                                v-for="view in views"
                                :key="view.id"
                                data-saved-view-item
                                :data-id="view.id"
                                :data-default="view.is_default ? 'true' : undefined"
                                class="flex min-h-[2.5rem] items-center gap-1 px-2"
                            >
                                <!-- rename in place -->
                                <form v-if="renaming === view.id" class="flex w-full items-center gap-1 py-1" @submit.prevent="rename(view)">
                                    <div class="min-w-0 flex-1">
                                        <BaseInput
                                            v-model="renameText"
                                            size="sm"
                                            maxlength="80"
                                            placeholder="Название фильтра"
                                            aria-label="Новое название фильтра"
                                            data-saved-view-rename-input
                                        />
                                    </div>
                                    <button type="submit" :class="iconButton" title="Сохранить название" :disabled="busy === view.id" data-saved-view-rename-confirm>
                                        <Icon name="ph:check" class="size-4 text-green-600 dark:text-green-400" />
                                    </button>
                                    <button type="button" :class="iconButton" title="Отмена" @click="renaming = null">
                                        <Icon name="ph:x" class="size-4" />
                                    </button>
                                </form>

                                <!-- «Удалить?» in place -->
                                <template v-else-if="deleting === view.id">
                                    <span class="min-w-0 flex-1 truncate px-2 text-sm text-muted-700 dark:text-muted-200">Удалить «{{ view.name }}»?</span>
                                    <BaseButton size="sm" color="danger" :loading="busy === view.id" data-saved-view-delete-confirm @click="remove(view)">Удалить</BaseButton>
                                    <BaseButton size="sm" @click="deleting = null">Нет</BaseButton>
                                </template>

                                <template v-else>
                                    <button
                                        type="button"
                                        class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted-100 dark:hover:bg-muted-700"
                                        :class="active?.id === view.id
                                            ? 'font-medium text-primary-600 dark:text-primary-300'
                                            : 'text-muted-700 dark:text-muted-200'"
                                        :title="`Применить «${view.name}»`"
                                        data-saved-view-apply
                                        @click="apply(view)"
                                    >
                                        <Icon v-if="active?.id === view.id" name="ph:check" class="size-4 shrink-0" />
                                        <span class="truncate">{{ view.name }}</span>
                                        <span
                                            v-if="view.is_default"
                                            class="shrink-0 rounded-full bg-amber-500/15 px-1.5 text-[11px] font-normal text-amber-700 dark:text-amber-300"
                                        >по умолчанию</span>
                                    </button>
                                    <button
                                        type="button"
                                        :class="iconButton"
                                        :title="view.is_default ? 'Не применять при открытии списка' : 'По умолчанию: применять при открытии списка'"
                                        :aria-pressed="view.is_default"
                                        :disabled="busy === view.id"
                                        data-saved-view-default
                                        @click="toggleDefault(view)"
                                    >
                                        <Icon :name="view.is_default ? 'ph:star-fill' : 'ph:star'" class="size-4" :class="view.is_default ? 'text-amber-500' : ''" />
                                    </button>
                                    <button type="button" :class="iconButton" title="Переименовать" data-saved-view-rename @click="startRename(view)">
                                        <Icon name="ph:pencil-simple" class="size-4" />
                                    </button>
                                    <button type="button" :class="[iconButton, 'hover:!text-rose-600 dark:hover:!text-rose-400']" title="Удалить" data-saved-view-delete @click="startDelete(view)">
                                        <Icon name="ph:trash" class="size-4" />
                                    </button>
                                </template>
                            </li>
                        </ul>
                    </div>

                    <div class="border-t border-muted-200 px-4 py-3 dark:border-muted-700">
                        <form v-if="naming" class="flex flex-col gap-2" @submit.prevent="save">
                            <BaseInput
                                v-model="newName"
                                size="sm"
                                maxlength="80"
                                placeholder="Название, например «Мои горячие в Ташкенте»"
                                aria-label="Название фильтра"
                                data-saved-view-name
                            />
                            <BaseCheckbox
                                v-model="newDefault"
                                label="По умолчанию: применять при открытии списка"
                                color="primary"
                                data-saved-view-new-default
                            />
                            <div class="flex justify-end gap-2">
                                <BaseButton size="sm" type="button" @click="naming = false">Отмена</BaseButton>
                                <BaseButton
                                    size="sm"
                                    color="primary"
                                    type="submit"
                                    :loading="saving"
                                    :disabled="!cleanName(newName)"
                                    data-saved-view-save-confirm
                                >Сохранить</BaseButton>
                            </div>
                        </form>
                        <template v-else>
                            <BaseButton
                                size="sm"
                                class="w-full"
                                :disabled="empty || full"
                                :title="empty ? 'Сначала задайте фильтры списка' : full ? `Не больше ${MAX_VIEWS} фильтров: удалите ненужные` : 'Сохранить фильтры, которые сейчас применены'"
                                data-saved-view-save
                                @click="startNaming"
                            >
                                <Icon name="ph:floppy-disk" class="me-1.5 size-4" />
                                Сохранить текущие…
                            </BaseButton>
                            <p v-if="empty" class="mt-1.5 text-xs text-muted-400">Сначала задайте фильтры списка.</p>
                            <p v-else-if="full" class="mt-1.5 text-xs text-muted-400">Не больше {{ MAX_VIEWS }} фильтров: удалите ненужные.</p>
                        </template>
                        <p v-if="error" role="alert" class="mt-2 text-xs text-rose-600 dark:text-rose-400" data-saved-views-error>{{ error }}</p>
                    </div>
                </div>
            </Transition>
        </Teleport>
    </div>
</template>
