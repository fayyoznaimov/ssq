<template>
    <section class="flex flex-col gap-6">
        <header>
            <h1 class="text-xl">
                Поля карточек
            </h1>
            <p class="text-sm text-muted-500">
                Дополнительные поля компаний, контактов, сделок и товаров. В карточке видны заполненные и обязательные
                поля, пустые открываются ссылкой «Ещё поля». Удаление поля удаляет и все его значения.
            </p>
        </header>
        <BaseTabs
            v-model="activeTab"
            :tabs="tabs"
        >
            <template #tab="{ activeValue }">
                <FieldsSettings
                    :key="activeValue"
                    :target="activeValue"
                />
            </template>
        </BaseTabs>
    </section>
</template>

<script setup lang="ts">
import FieldsSettings from "~/components/company/FieldsSettings.vue";

// The fields were set up in a tab «Настройка» of every company and contact card (the cards were cluttered
// with «Обязательное поле», «Сохранить», «Удалить»); now here, the cards link to it with «Настроить поля».
type Target = "company" | "user" | "deal" | "product";
const tabs: { label: string; value: Target }[] = [
    { label: "Компании", value: "company" },
    { label: "Контакты", value: "user" },
    { label: "Сделки", value: "deal" },
    { label: "Товары", value: "product" },
];

const route = useRoute();
const asked = String(route.query.target ?? "");
const activeTab = ref<Target>(tabs.some((t) => t.value === asked) ? (asked as Target) : "company");

definePageMeta({
    authRoute: true,
    layout: "account",
    verbose: "Поля карточек",
    subject: "Settings",
});

useHead({ title: "Поля карточек" });
</script>
