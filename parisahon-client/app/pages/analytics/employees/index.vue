<script lang="ts" setup>
/**
 * «По сотрудникам» counted the deals and the tasks of each employee; «По менеджерам» counts them too now
 * (with the tasks done and overdue), so the old address leads there with the same period (a redirect of the
 * router: nothing of this page is shown).
 */
definePageMeta({
    authRoute: true,
    layout: 'account',
    verbose: 'По сотрудникам',
    redirect: (to) => ({ path: '/analytics/managers', query: to.query }),
});
</script>

<template>
    <div />
</template>
