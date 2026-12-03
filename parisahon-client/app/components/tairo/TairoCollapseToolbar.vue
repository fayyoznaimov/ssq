<template>
    <div
        :class="props.horizontalScroll && 'pe-4 xl:pe-10'"
        class="relative z-50 mb-5 flex h-20 items-center gap-2"
    >
        <TairoCollapseBurger
            v-if="showNavBurger"
            id="openMenu"
            class="-ms-3"
        />

        <BaseHeading
            v-if="app.tairo.collapse?.toolbar?.showTitle"
            as="h1"
            class="text-muted-800 dark:text-white min-w-0 flex-1 xs:!text-lg xs:!font-normal"
            size="2xl"
            weight="light"
        >
            <slot name="title">
                {{ route.meta.title }}
            </slot>
        </BaseHeading>
        <div v-if="!app.tairo.collapse?.toolbar?.showTitle" class="ms-auto" />
        <!-- the quick links of an open card (phone, e-mail, messengers, the next task): composables/usePageHead.ts -->
        <PageHeadLinks />
        <BaseThemeToggle class="shrink-0" />
        <UserNav :user="user" />
    </div>
</template>

<script lang="ts" setup>
import PageHeadLinks from '~/components/tairo/PageHeadLinks.vue';
import TairoCollapseBurger from '~/components/tairo/TairoCollapseBurger.vue';
import UserNav from '~/components/tairo/UserNav.vue';
import type { User } from '~/types/user';

const props = withDefaults(defineProps<{ collapse?: boolean, horizontalScroll?: boolean }>(), {collapse: true});

const app = useAppConfig();
const route = useRoute();
const user = useState<User>('user');

const showNavBurger = computed(() => props.collapse && app.tairo.collapse?.toolbar?.showNavBurger);
</script>
