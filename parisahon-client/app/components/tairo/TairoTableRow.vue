<script setup lang="ts">
// active: the row open in the quick view next to the list
const props = withDefaults(defineProps<{ hoverable?: boolean; active?: boolean }>(), {hoverable: true, active: false});
</script>

<template>
    <tr
        class="group"
        :class="[
            props.hoverable
                ? 'hover:bg-muted-50 dark:hover:bg-muted-900 transition-colors duration-300'
                : '',
            props.active ? '!bg-primary-500/10' : '',
        ]"
        :data-active="props.active || undefined"
    >
        <slot></slot>
    </tr>
</template>
