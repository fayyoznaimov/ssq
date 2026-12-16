<template>
    <!-- the quick links of a card on the right of the toolbar, before the theme toggle (usePageHead): the phone
         (tel:), e-mail (mailto:), Telegram, WhatsApp, the next task. From lg in a row, each cut with «…»;
         on a phone one button opens them as a menu, so the toolbar stays one line -->
    <div
        v-if="links.length"
        class="flex min-w-0 shrink items-center"
        data-page-head-links
    >
        <div class="hidden min-w-0 items-center gap-x-4 lg:flex">
            <component
                :is="link.to ? NuxtLink : link.modal ? 'button' : link.href ? 'a' : 'span'"
                v-for="link in links"
                :key="link.key"
                v-bind="link.to ? { to: link.to } : link.modal ? { type: 'button' } : link.href ? { href: link.href } : {}"
                :target="link.external ? '_blank' : undefined"
                :rel="link.external ? 'noopener' : undefined"
                class="inline-flex min-w-0 max-w-[14rem] items-center gap-1 text-sm"
                :class="isAction(link) ? (link.color || 'text-primary-600 hover:underline dark:text-primary-300') : 'text-muted-600 dark:text-muted-300'"
                :title="link.title || link.label"
                :data-head-link="link.key"
                @click="openModal(link)"
            >
                <Icon
                    :name="link.icon"
                    class="size-4 shrink-0"
                />
                <span class="truncate" :class="link.compact && 'hidden 2xl:inline'">{{ link.label }}</span>
            </component>
        </div>
        <BaseDropdown
            class="lg:hidden"
            placement="bottom-end"
            rounded="md"
            fixed
        >
            <template #button>
                <button
                    type="button"
                    class="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-600 hover:bg-muted-200/70 dark:text-muted-200 dark:hover:bg-muted-800"
                    title="Телефон, почта, мессенджеры"
                    aria-label="Телефон, почта, мессенджеры"
                    data-head-menu
                >
                    <Icon
                        :name="links[0].icon"
                        class="size-5"
                    />
                </button>
            </template>
            <BaseDropdownItem
                v-for="link in links"
                :key="link.key"
                :href="link.href"
                :to="link.to"
                :target="link.external ? '_blank' : undefined"
                :rel="link.external ? 'noopener' : undefined"
                :title="link.label"
                :data-head-link="link.key"
                @click="openModal(link)"
            >
                <template #start>
                    <Icon
                        :name="link.icon"
                        class="me-2 size-4 shrink-0 text-muted-500"
                    />
                </template>
            </BaseDropdownItem>
        </BaseDropdown>
    </div>
</template>

<script setup lang="ts">
import BaseDropdown from "~/components/base/BaseDropdown.vue";
import BaseDropdownItem from "~/components/base/BaseDropdownItem.vue";
import { NuxtLink } from "#components";
import { type PageHeadLink, usePageHeadState } from "~/composables/usePageHead";
import { bus } from "~/constants";

const head = usePageHeadState();
const links = computed(() => head.value?.links ?? []);

const isAction = (link: PageHeadLink) => !!(link.href || link.to || link.modal);

function openModal(link: PageHeadLink) {
    if (link.modal) bus.emit("modals.open", { id: link.modal.id, data: link.modal.data || {} });
}
</script>
