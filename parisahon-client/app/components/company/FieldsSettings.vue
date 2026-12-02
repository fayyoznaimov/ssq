<template>
    <!-- The extra fields of one kind of card (Настройки → Поля карточек, admin only): the name, «Обязательное»,
         save, delete, add. The cards themselves show only the values of the fields. -->
    <section
        class="flex max-w-2xl flex-col gap-3"
        :data-fields-settings="target"
    >
        <BasePlaceload
            v-if="loading"
            class="h-10 w-full rounded-md"
        />
        <p
            v-else-if="!rows.length"
            class="text-sm text-muted-500 dark:text-muted-400"
        >
            Дополнительных полей пока нет.
        </p>
        <ul
            v-else
            class="flex flex-col gap-2"
        >
            <li
                v-for="row in rows"
                :key="row.id"
                class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-muted-200 bg-white p-2 dark:border-muted-700 dark:bg-muted-800"
            >
                <BaseInput
                    v-model="row.field"
                    type="text"
                    placeholder="Название поля, пр.: Город"
                    icon="ph:textbox"
                    :classes="{ wrapper: 'min-w-[12rem] flex-1' }"
                    @keydown.enter.prevent="save(row)"
                />
                <BaseSwitchThin
                    v-model="row.is_required"
                    label="Обязательное"
                    :classes="{ wrapper: 'max-w-fit' }"
                />
                <div class="ms-auto flex items-center gap-2">
                    <BaseButton
                        size="sm"
                        :color="changed(row) ? 'primary' : 'default'"
                        :disabled="!changed(row) || busy === row.id"
                        :loading="busy === row.id"
                        @click="save(row)"
                    >
                        {{ isNew(row) ? "Добавить" : "Сохранить" }}
                    </BaseButton>
                    <BaseButton
                        size="sm"
                        variant="pastel"
                        color="danger"
                        :disabled="busy === row.id"
                        :title="isNew(row) ? 'Убрать' : 'Удалить поле и все его значения'"
                        @click="remove(row)"
                    >
                        <Icon
                            name="ph:trash"
                            class="size-4"
                        />
                    </BaseButton>
                </div>
            </li>
        </ul>
        <BaseButton
            variant="pastel"
            class="self-start"
            :disabled="loading"
            @click="add"
        >
            <Icon
                class="me-2 size-4"
                name="ph:plus"
            />
            Добавить поле
        </BaseButton>
    </section>
</template>

<script lang="ts" setup>
import { confirmFillerDelete } from "~/components/company/fillerDelete";
import type { Filler } from "~/types/filler";
import { promiseResult } from "~/utils/result";

/** «company» — companies, «user» — contacts, «deal» — deals, «product» — products (Filler.target of the API). */
const props = defineProps<{ target: string }>();

const toast = useToast("GlobalToast");
const fillersService = useService("fillers", { auth: true });

const rows = ref<Filler[]>([]);
// the saved name and «Обязательное» of each field: «Сохранить» is active only for a change
const saved = ref<Record<number, { field: string; is_required: boolean }>>({});
const loading = ref(true);
const busy = ref<number | null>(null);
let fakeId = -1;

function remember(row: Filler) {
    saved.value[row.id] = { field: row.field, is_required: !!row.is_required };
}

const isNew = (row: Filler) => row.id < 0;

function changed(row: Filler) {
    const was = saved.value[row.id];
    return row.id < 0 || !was || was.field !== row.field || was.is_required !== !!row.is_required;
}

async function load() {
    loading.value = true;
    const result = await promiseResult(fillersService.find().exec());
    loading.value = false;
    if (!result.ok) {
        toast.show({ message: result.error.message, type: "error", timeout: 4000 });
        return;
    }
    const all = (result.value ?? {}) as Record<string, Filler[]>;
    rows.value = (all[props.target] ?? []).map((f) => ({ ...f }));
    saved.value = {};
    rows.value.forEach(remember);
}

function add() {
    rows.value.push({
        id: --fakeId,
        field: "",
        target: props.target,
        created_at: new Date().toISOString(),
        is_required: false,
    });
}

async function save(row: Filler) {
    if (!changed(row) || busy.value !== null) return;
    const field = String(row.field ?? "").trim();
    // the API takes a name of 3 to 255 characters
    if (field.length < 3) {
        toast.show({ message: "Название поля — не короче 3 символов", type: "error", timeout: 3000 });
        return;
    }
    busy.value = row.id;
    const body = { field, target: props.target, is_required: !!row.is_required };
    const created = isNew(row);
    const result = await promiseResult(
        created ? fillersService.create<Filler>(body).exec() : fillersService.patch(row.id, body).exec(),
    );
    busy.value = null;
    if (!result.ok) {
        toast.show({ message: result.error.message, type: "error", timeout: 4000 });
        return;
    }
    if (created) {
        const fresh = { ...(result.value as Filler) };
        const idx = rows.value.findIndex((r) => r.id === row.id);
        if (idx >= 0) rows.value.splice(idx, 1, fresh);
        remember(fresh);
    } else {
        row.field = field;
        remember(row);
    }
    toast.show({ message: created ? "Поле добавлено" : "Сохранено", type: "success", timeout: 2000 });
}

async function remove(row: Filler) {
    if (row.id < 0) {
        rows.value = rows.value.filter((r) => r.id !== row.id);
        return;
    }
    // deleting a field deletes its value in every card: say how many, and ask
    if (!(await confirmFillerDelete(fillersService, row.id))) return;
    busy.value = row.id;
    const result = await promiseResult(fillersService.remove(row.id).exec());
    busy.value = null;
    if (!result.ok) {
        toast.show({ message: result.error.message, type: "error", timeout: 4000 });
        return;
    }
    rows.value = rows.value.filter((r) => r.id !== row.id);
    delete saved.value[row.id];
    toast.show({ message: "Поле удалено", type: "success", timeout: 2000 });
}

onMounted(load);
</script>
