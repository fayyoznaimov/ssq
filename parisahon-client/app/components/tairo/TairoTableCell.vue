<script setup lang="ts">
const props = withDefaults(
    defineProps<{
    light?: boolean
    spaced?: boolean
    // a row of 40 px instead of 56
    dense?: boolean
  }>(),
    {
        light: false,
        spaced: false,
        dense: false,
    },
);
</script>

<template>
    <td
        class="font-alt whitespace-nowrap text-sm"
        :class="[
            props.light
                ? 'text-muted-500 dark:text-white'
                : 'text-muted-800 dark:text-white',
            props.spaced ? 'p-4' : props.dense ? 'py-2' : 'py-4',
        ]"
    >
        <slot></slot>
    </td>
</template>
