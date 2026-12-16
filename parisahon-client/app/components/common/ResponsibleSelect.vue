<template>
    <!-- «Ответственный» of a client: one of the live employees, or nobody -->
    <BaseSelect
        :model-value="modelValue == null ? '' : String(modelValue)"
        :label="label"
        icon="ph:user-circle"
        :classes="classes"
        :disabled="disabled"
        :loading="loading && !staff.length"
        data-responsible
        @update:model-value="onPick"
        @focus="load()"
    >
        <option value="">{{ emptyLabel }}</option>
        <!-- the chosen one stays visible while the list loads, or when the account is not in it any more -->
        <option v-if="modelValue != null && !staff.some((p) => p.id === modelValue)" :value="String(modelValue)">
            {{ currentName || 'Сотрудник' }}
        </option>
        <option v-for="person in staff" :key="person.id" :value="String(person.id)">
            {{ person.username }}{{ person.group?.name ? ` · ${person.group.name}` : '' }}
        </option>
    </BaseSelect>
</template>

<script setup lang="ts">
import BaseSelect from '~/components/form/BaseSelect.vue';
import { useStaff } from '~/composables/useStaff';

const props = withDefaults(defineProps<{
    modelValue: number | null | undefined;
    label?: string;
    // the name of the chosen employee before the list is loaded
    currentName?: string | null;
    emptyLabel?: string;
    disabled?: boolean;
    classes?: Record<string, string>;
}>(), {
    label: 'Ответственный',
    currentName: null,
    emptyLabel: 'Не назначен',
    disabled: false,
    classes: () => ({}),
});

const emit = defineEmits<{ (e: 'update:modelValue', value: number | null): void }>();
const { staff, loading, load } = useStaff();

function onPick(value: string | number | null) {
    const id = value === '' || value == null ? null : Number(value);
    if (id !== (props.modelValue ?? null)) emit('update:modelValue', id);
}

onMounted(() => load());
</script>
