<template>
    <section class="w-full flex flex-col relative h-full dark:bg-muted-800">
        <!-- the actions in a mail service's order: the letter (delete, archive, folder, spam), the answer, the marks, the next letter -->
        <div class="sticky top-0 z-10 flex items-center gap-0.5 overflow-x-auto border-b border-b-muted-200 bg-white px-2 py-1.5 dark:border-muted-700 dark:bg-muted-800">
            <button v-if="closable" type="button" :class="tool" title="К списку (Esc)" @click="emits('close')">
                <Icon name="ph:arrow-left" class="size-5" />
            </button>
            <template v-if="email.id">
                <button v-if="!email.deleted_at" type="button" :class="tool" title="Удалить (Delete)" @click="removeLetter">
                    <Icon name="ph:trash" class="size-5" /><span class="hidden xl:inline">Удалить</span>
                </button>
                <button v-else type="button" :class="tool" title="Восстановить" @click="restore">
                    <Icon name="ph:arrow-counter-clockwise" class="size-5" /><span class="hidden xl:inline">Восстановить</span>
                </button>
                <button v-if="!email.deleted_at && !email.is_spam" type="button" :class="tool" :disabled="archiving" :title="email.archived ? 'Вернуть во «Входящие»' : 'В архив (E)'" @click="toggleArchive">
                    <Icon :name="email.archived ? 'ph:tray-arrow-up' : 'ph:archive'" class="size-5" /><span class="hidden xl:inline">{{ email.archived ? 'Из архива' : 'В архив' }}</span>
                </button>
                <button v-if="!email.deleted_at" type="button" :class="[tool, choosingFolder ? 'bg-muted-100 dark:bg-muted-700' : '']" title="В папку" @click="choosingFolder = !choosingFolder">
                    <Icon name="ph:folder-simple-plus" class="size-5" /><span class="hidden xl:inline">В папку</span>
                </button>
                <button v-if="!email.deleted_at && email.is_spam" type="button" :class="tool" title="Не спам" @click="markAsNotSpam">
                    <Icon name="ph:tray" class="size-5" /><span class="hidden xl:inline">Не спам</span>
                </button>
                <button v-else-if="!email.deleted_at" type="button" :class="tool" title="Это спам" @click="markAsSpam">
                    <Icon name="lucide:octagon-alert" class="size-5" /><span class="hidden xl:inline">Спам</span>
                </button>
                <span class="mx-1 h-5 w-px shrink-0 bg-muted-200 dark:bg-muted-600" />
                <button v-if="!email.deleted_at" type="button" :class="tool" title="Ответить (R)" @click="openReply">
                    <Icon name="ph:arrow-bend-up-left" class="size-5" /><span class="hidden md:inline">Ответить</span>
                </button>
                <button v-if="!email.deleted_at && ccAll.length" type="button" :class="tool" title="Ответить всем (Shift + R)" @click="openReplyAll">
                    <Icon name="ph:arrow-bend-double-up-left" class="size-5" /><span class="hidden lg:inline">Ответить всем</span>
                </button>
                <button type="button" :class="tool" title="Переслать (F)" @click="forward">
                    <Icon name="ph:arrow-bend-up-right" class="size-5" /><span class="hidden md:inline">Переслать</span>
                </button>
                <span class="mx-1 h-5 w-px shrink-0 bg-muted-200 dark:bg-muted-600" />
                <button type="button" :class="tool" :title="email.flagged ? 'Снять флажок (I)' : 'Отметить флажком (I)'" @click="toggleFlag">
                    <Icon :name="email.flagged ? 'ph:flag-fill' : 'ph:flag'" class="size-5" :class="email.flagged ? 'text-rose-500' : ''" />
                </button>
                <button type="button" :class="[tool, panel === 'responsible' ? 'bg-muted-100 dark:bg-muted-700' : '']" title="Ответственный за письмо" @click="togglePanel('responsible')">
                    <Icon name="ph:user-circle-plus" class="size-5" />
                </button>
                <button v-if="email.outgoing" type="button" :class="[tool, panel === 'remind' ? 'bg-muted-100 dark:bg-muted-700' : '']" title="Напомнить, если не ответят" @click="togglePanel('remind')">
                    <Icon name="ph:bell-ringing" class="size-5" :class="email.remind_at ? 'text-amber-500' : ''" />
                </button>
                <!-- a letter of no deal («Неразобранные»): into a deal and / or its sender to a contact -->
                <button v-if="!choosingDeal && !email.deals?.length" type="button" :class="tool" title="Привязать к сделке или контакту" @click="choosingDeal = true">
                    <Icon name="ph:link" class="size-5" /><span class="hidden 2xl:inline">Привязать</span>
                </button>
                <button type="button" :class="tool" title="Печать" @click="onPrint">
                    <Icon name="ph:printer" class="size-5" />
                </button>
            </template>
            <span v-if="hasPrev || hasNext" class="ms-auto flex shrink-0 items-center gap-0.5">
                <button type="button" :class="tool" :disabled="!hasPrev" title="Предыдущее письмо (Ctrl + ←)" @click="emits('navigate', -1)">
                    <Icon name="ph:caret-up" class="size-5" />
                </button>
                <button type="button" :class="tool" :disabled="!hasNext" title="Следующее письмо (Ctrl + →)" @click="emits('navigate', 1)">
                    <Icon name="ph:caret-down" class="size-5" />
                </button>
            </span>
        </div>
        <!-- «Ответственный», «Напомнить, если не ответят» -->
        <div v-if="panel" class="flex flex-wrap items-center gap-2 border-b border-b-muted-200 bg-muted-50 px-4 py-2 text-sm dark:border-muted-700 dark:bg-muted-900">
            <template v-if="panel === 'responsible'">
                <span class="text-muted-600 dark:text-muted-300">Ответственный за письмо{{ thread.length > 1 ? ' и всю переписку' : '' }}:</span>
                <select
                    :value="email.responsible?.id ?? ''"
                    class="rounded-md border border-muted-300 bg-transparent px-2 py-1 outline-none dark:border-muted-600 dark:bg-muted-800"
                    @change="setResponsible(($event.target as HTMLSelectElement).value)"
                >
                    <option value="">Никто</option>
                    <option v-for="person of staff" :key="person.id" :value="person.id">{{ person.username }}</option>
                </select>
                <span class="text-xs text-muted-500 dark:text-muted-400">Он увидит письмо в «Назначенные мне», даже если оно не из его ящика.</span>
            </template>
            <template v-else>
                <RemindSelect :model-value="null" @update:model-value="setRemind" />
                <button v-if="email.remind_at" type="button" class="text-xs text-rose-600 hover:underline dark:text-rose-400" @click="setRemind(null)">Не напоминать</button>
                <span class="text-xs text-muted-500 dark:text-muted-400">Если клиент не ответит, CRM поставит вам задачу.</span>
            </template>
            <button type="button" class="ms-auto text-xs text-muted-500 hover:underline" @click="panel = null">Закрыть</button>
        </div>
        <div class="flex flex-col gap-1 border-b border-b-muted-200 px-4 py-3 dark:border-muted-700">
                <BaseHeading as="h2" size="xl" weight="medium" class="break-words">{{ email.subject?.trim() || '(без темы)' }}</BaseHeading>
                <!-- who the letter is with and the deals it is in -->
                <div v-if="email.client?.contact || email.client?.company || email.deals?.length" class="flex flex-wrap items-center gap-2 text-sm">
                    <NuxtLink
                        v-if="email.client?.contact"
                        :to="'/lists/contacts/' + email.client.contact.id"
                        class="inline-flex items-center gap-1 text-muted-700 hover:text-primary-600 hover:underline dark:text-muted-200"
                    >
                        <Icon name="ph:user" class="size-4" />{{ email.client.contact.username }}
                    </NuxtLink>
                    <NuxtLink
                        v-if="email.client?.company"
                        :to="'/lists/companies/' + email.client.company.id"
                        class="inline-flex items-center gap-1 text-muted-700 hover:text-primary-600 hover:underline dark:text-muted-200"
                    >
                        <Icon name="ph:buildings" class="size-4" />{{ email.client.company.name }}
                    </NuxtLink>
                    <NuxtLink
                        v-for="deal of email.deals ?? []"
                        :key="deal.id"
                        :to="'/deals/' + deal.id"
                        class="inline-flex items-center gap-1 rounded-md bg-muted-100 px-2 py-0.5 text-muted-800 hover:text-primary-600 dark:bg-muted-700 dark:text-muted-100"
                    >
                        <Icon name="ph:currency-circle-dollar" class="size-4" />№{{ deal.display_id }} {{ deal.label }}
                        <span v-if="deal.closed" class="text-xs text-muted-400">(закрыта)</span>
                    </NuxtLink>
                </div>
                <div v-if="email.archived || email.folders?.length || email.flagged || email.responsible || email.remind_at" class="flex flex-wrap items-center gap-2 text-xs">
                    <span v-if="email.flagged" class="inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-0.5 text-rose-700 dark:text-rose-300">
                        <Icon name="ph:flag-fill" class="size-3.5" />Отмечено флажком
                    </span>
                    <button
                        v-if="email.responsible"
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md bg-primary-500/10 px-2 py-0.5 text-primary-700 hover:underline dark:text-primary-200"
                        title="Изменить ответственного"
                        @click="panel = 'responsible'"
                    >
                        <Icon name="ph:user-circle" class="size-3.5" />Ответственный: {{ email.responsible.username }}
                    </button>
                    <button
                        v-if="email.remind_at"
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-amber-700 hover:underline dark:text-amber-300"
                        title="Изменить напоминание"
                        @click="panel = 'remind'"
                    >
                        <Icon name="ph:bell-ringing" class="size-3.5" />Напомню {{ dayText(email.remind_at) }}, если не ответят
                    </button>
                    <span v-if="email.archived" class="inline-flex items-center gap-1 rounded-md bg-muted-100 px-2 py-0.5 text-muted-700 dark:bg-muted-700 dark:text-muted-200">
                        <Icon name="ph:archive" class="size-3.5" />В архиве
                    </span>
                    <span
                        v-for="folder of email.folders ?? []"
                        :key="folder.id"
                        class="inline-flex items-center gap-1 rounded-md bg-primary-500/10 px-2 py-0.5 text-primary-700 dark:text-primary-200"
                    >
                        <Icon name="ph:folder" class="size-3.5" />{{ folder.name }}
                    </span>
                </div>
            </div>
        <div
            v-if="choosingDeal"
            class="p-4 border-b border-b-muted-200 dark:border-muted-700 flex flex-col gap-3 bg-muted-50 dark:bg-muted-900"
        >
            <p class="text-sm text-muted-600 dark:text-muted-300">
                Письмо попадёт в историю выбранной сделки. Если выбрать контакт, адрес {{ counterpart || 'отправителя' }} станет его адресом:
                прежние и следующие письма с этого адреса будут привязываться сами. Если выбрать компанию, откроется
                карточка нового контакта этой компании с адресом отправителя.
            </p>
            <div class="flex flex-col gap-2 lg:flex-row lg:items-end">
                <BaseAutocomplete
                    v-model="selectedDeal"
                    label="Сделка"
                    placeholder="Название или номер сделки"
                    :fixed="true"
                    :items="deals.data"
                    :properties="{label: 'label', value: 'id', sublabel: (deal: Deal) => `№${deal.display_id ?? deal.id}`}"
                    :display-value="(deal: Deal) => deal?.label ?? ''"
                    dropdown
                    clearable
                    :classes="{wrapper: 'w-full lg:max-w-xs'}"
                    @input="onDealInput"
                />
                <BaseAutocomplete
                    v-if="!email.outgoing"
                    v-model="selectedContact"
                    label="Контакт или компания"
                    placeholder="Имя, компания, телефон или почта"
                    :fixed="true"
                    :items="contacts"
                    :properties="{label: 'name', value: 'id', sublabel: contactSublabel}"
                    :display-value="(contact: LinkTarget) => contact?.name ?? contact?.username ?? ''"
                    dropdown
                    clearable
                    :classes="{wrapper: 'w-full lg:max-w-xs'}"
                    @input="onContactInput"
                />
                <div class="flex gap-2">
                    <BaseButton color="primary" :loading="linkBusy" :disabled="linkBusy || (!selectedDeal && !selectedContact)" @click="onLink">Привязать</BaseButton>
                    <BaseButton variant="pastel" @click="choosingDeal = false; selectedDeal = undefined; selectedContact = undefined">Отмена</BaseButton>
                </div>
            </div>
        </div>
        <!-- «В папку»: the user's own folders; a click puts the letter in or takes it out -->
        <div
            v-if="choosingFolder"
            class="p-4 border-b border-b-muted-200 dark:border-muted-700 flex flex-col gap-3 bg-muted-50 dark:bg-muted-900"
        >
            <div class="flex flex-wrap gap-2">
                <button
                    v-for="folder of folders"
                    :key="folder.id"
                    type="button"
                    class="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-sm"
                    :class="inFolder(folder.id)
                        ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-200'
                        : 'border-muted-300 text-muted-700 hover:border-primary-400 dark:border-muted-600 dark:text-muted-200'"
                    @click="toggleFolder(folder.id)"
                >
                    <Icon :name="inFolder(folder.id) ? 'ph:check' : 'ph:folder'" class="size-4" />{{ folder.name }}
                </button>
                <span v-if="!folders.length" class="text-sm text-muted-500">Своих папок ещё нет: создайте первую.</span>
            </div>
            <form class="flex flex-wrap items-center gap-2" @submit.prevent="createFolder">
                <input
                    v-model="newFolder"
                    maxlength="80"
                    placeholder="Новая папка"
                    class="rounded-md border border-muted-300 bg-transparent px-2 py-1 text-sm text-muted-900 outline-none dark:border-muted-600 dark:text-white"
                >
                <BaseButton size="sm" type="submit" color="primary" :disabled="!newFolder.trim()">Создать и положить</BaseButton>
                <BaseButton size="sm" variant="pastel" @click="choosingFolder = false">Закрыть</BaseButton>
            </form>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
            <ul class="flex flex-col gap-2 py-2 px-4 mb-[28rem]">
                <!-- the letter opened: who, when, to whom; its files over its text (components/mail/ConversationLetter.vue) -->
                <li class="rounded-md border border-muted-200 p-3 dark:border-muted-600 dark:bg-muted-700">
                    <ConversationLetter
                        :letter="email"
                        :inline="inline"
                        :trusted="trusted"
                        :quote-as-history="!others.length"
                    />
                </li>
                <!-- «Вся переписка»: the other letters of the conversation, ours too, the newest first -->
                <template v-if="others.length">
                    <li class="px-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-500 dark:text-muted-400">
                        Вся переписка · {{ thread.length }} {{ lettersWord(thread.length) }}
                    </li>
                    <li
                        v-for="(letter, index) of others"
                        :key="letter.id"
                        class="rounded-md border border-muted-200 p-3 dark:border-muted-600 dark:bg-muted-700/60"
                    >
                        <ConversationLetter :letter="letter" collapsible :start-open="index < 3" :trusted="trusted">
                            <template #actions>
                                <button
                                    type="button"
                                    class="rounded p-1 hover:bg-muted-100 dark:hover:bg-muted-600"
                                    title="Открыть это письмо: ответить на него, переслать"
                                    @click="openLetter(letter.id)"
                                ><Icon name="ph:arrow-square-out" class="size-4" /></button>
                            </template>
                        </ConversationLetter>
                    </li>
                </template>
            </ul>
        </div>
        <section class="absolute bottom-0 shadow-md w-full p-3 md:p-4 bg-white dark:bg-muted-800">
            <!-- «Быстрые ответы»: a short answer put into the reply (it is sent only by «Отправить») -->
            <div v-if="!replyOpen && email.id && !email.deleted_at && !email.outgoing" class="mb-2 flex gap-2 overflow-x-auto">
                <button
                    v-for="phrase of QUICK_REPLIES"
                    :key="phrase"
                    type="button"
                    class="shrink-0 rounded-full border border-muted-300 px-3 py-1 text-xs text-muted-700 hover:border-primary-400 hover:text-primary-600 dark:border-muted-600 dark:text-muted-200"
                    @click="quickReply(phrase)"
                >{{ phrase }}</button>
            </div>
            <!-- a phone: the actions at hand, at the bottom of the screen -->
            <div v-if="!replyOpen && email.id && !email.deleted_at" class="mb-2 grid grid-cols-4 gap-1 md:hidden">
                <button type="button" class="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] text-muted-700 active:bg-muted-100 dark:text-muted-200" @click="openReply">
                    <Icon name="ph:arrow-bend-up-left" class="size-5" />Ответить
                </button>
                <button type="button" class="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] text-muted-700 active:bg-muted-100 dark:text-muted-200" @click="forward">
                    <Icon name="ph:arrow-bend-up-right" class="size-5" />Переслать
                </button>
                <button v-if="!email.is_spam" type="button" class="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] text-muted-700 active:bg-muted-100 dark:text-muted-200" :disabled="archiving" @click="toggleArchive">
                    <Icon :name="email.archived ? 'ph:tray-arrow-up' : 'ph:archive'" class="size-5" />{{ email.archived ? 'Из архива' : 'В архив' }}
                </button>
                <button type="button" class="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] text-rose-600 active:bg-muted-100 dark:text-rose-400" @click="removeLetter">
                    <Icon name="ph:trash" class="size-5" />Удалить
                </button>
            </div>
            <form class="rounded-md border border-muted-200 dark:border-muted-700 pb-2.5" :class="replyOpen ? '' : 'hidden md:block'" @submit.prevent="onSend">
                <details ref="detailsRef" class="group" @toggle="onReplyToggle">
                    <summary class="flex cursor-pointer items-center gap-2 p-2.5 text-sm group-open:hidden">
                        <Icon name="ph:arrow-bend-up-left" class="size-4 shrink-0 text-muted-500 dark:text-muted-300" />
                        <span class="shrink-0 text-muted-500 dark:text-muted-300">Написать ответ:</span>
                        <span class="truncate text-muted-900 dark:text-white">{{ replyTo.join(', ') }}</span>
                    </summary>
                    <div class="text-sm max-h-[70vh] overflow-y-auto">
                        <ul class="border-b border-b-muted-200 dark:border-b-muted-700">
                            <li class="p-2.5 text-sm flex flex-wrap items-center gap-3">
                                <span>
                                    <span class="text-muted-500 dark:text-muted-300">Email для: </span><span class="text-muted-900 dark:text-white">{{ replyTo.join(', ') }}</span>
                                </span>
                                <input v-for="address of replyTo" :key="address" type="hidden" name="to[]" :value="address">
                                <BaseCheckbox v-if="ccAll.length" v-model="replyAll" label="Ответить всем" rounded="sm" color="primary" />
                            </li>
                            <li class="flex items-center space-x-2 px-2.5 border-t border-t-muted-200 dark:border-t-muted-700">
                                <label class="text-muted-500 dark:text-muted-300" for="cc">Копия: </label>
                                <input id="cc" v-model="cc" class="outline-none py-2 text-muted-900 w-full bg-transparent dark:text-white" name="cc[]" placeholder="адреса через запятую" />
                                <button v-if="!showBcc" type="button" class="shrink-0 text-xs text-primary-600 hover:underline dark:text-primary-300" @click="showBcc = true">Скрытая копия</button>
                            </li>
                            <li v-if="showBcc" class="flex items-center space-x-2 px-2.5 border-t border-t-muted-200 dark:border-t-muted-700">
                                <label class="text-muted-500 dark:text-muted-300 shrink-0" for="bcc" title="Получатели скрытой копии не видны другим">Скрытая копия: </label>
                                <input id="bcc" v-model="bcc" class="outline-none py-2 text-muted-900 w-full bg-transparent dark:text-white" name="bcc[]" placeholder="адреса через запятую" />
                            </li>
                            <li class="flex items-center space-x-2 px-2.5 border-t border-t-muted-200 dark:border-t-muted-700">
                                <label class="text-muted-500 dark:text-muted-300" for="subject">Тема: </label>
                                <input id="subject" class="outline-none py-2 text-muted-900 w-full bg-transparent dark:text-white" v-model="emailSubject" name="subject" />
                            </li>
                            <li class="flex items-center px-2.5 border-t border-t-muted-200 dark:border-t-muted-700">
                                <label class="text-muted-500 dark:text-muted-300" for="transporter">От: </label>
                                <select id="transporter" v-model="transporterId" class="p-2 outline-none text-muted-900 appearance-none w-full bg-transparent dark:text-white dark:bg-muted-800" name="transporter_id">
                                    <option v-for="transporter in transporters" :value="String(transporter.id)">
                                        {{ transporter.email }}
                                    </option>
                                    <option value="">Общий ящик компании</option>
                                </select>
                            </li>
                            <li class="flex items-center px-2.5 border-t border-t-muted-200 dark:border-t-muted-700" v-if="!templatesLoading && templates.length">
                                <label class="text-muted-500 dark:text-muted-300" for="subject">Шаблон: </label>
                                <select class="p-2 outline-none text-muted-900 appearance-none w-full bg-transparent dark:text-white dark:bg-muted-800" @change="onTemplateChange">
                                    <option value="">...</option>
                                    <option :value="template.id" v-for="template in templates">
                                        {{ template.name }}
                                    </option>
                                </select>
                            </li>
                        </ul>
                        <Editor
                            ref="editorRef"
                            v-model="emailBody"
                            :saved-files="draft.files.value"
                            @files-changed="draft.touch()"
                            @remove-saved="draft.removeFile"
                        />
                        <div class="px-2.5 py-2 border-t border-t-muted-200 dark:border-t-muted-700">
                            <BaseCheckbox v-model="withQuote" label="Процитировать письмо под ответом" rounded="sm" color="primary" />
                        </div>
                        <SignaturePreview v-model="withSignature" />
                        <MailAssistant
                            v-model:body="emailBody"
                            v-model:subject="emailSubject"
                            :deal-id="selectedDeal?.id ?? email.deals?.[0]?.id"
                            :reply-to-email-id="email.id"
                        />
                        <div class="flex flex-wrap items-center gap-2 px-2.5">
                            <BaseButton color="primary" type="submit" :disabled="sending">Отправить</BaseButton>
                            <ScheduleSend :disabled="sending" @schedule="onSchedule" />
                            <RemindSelect v-model="remindDays" />
                            <BaseButton variant="pastel" @click="toggleEditor">Свернуть</BaseButton>
                            <BaseButton v-if="draft.draftId.value" variant="pastel" color="danger" @click="discardDraft">Удалить черновик</BaseButton>
                            <span class="text-xs text-muted-400">
                                <template v-if="draft.saving.value">Сохраняю черновик…</template>
                                <template v-else-if="draft.failed.value">Черновик не сохранён: {{ draft.failed.value }}</template>
                                <template v-else-if="draft.savedAt.value">Черновик сохранён в {{ draft.savedAt.value.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) }}</template>
                            </span>
                        </div>
                    </div>
                </details>
            </form>
        </section>
        <AddContactModal
            v-if="choosingDeal && email.id"
            id="LinkContactModal"
            :emails="[email]"
            :preset-company="linkCompany"
            @saved="onContactCreated"
        />
    </section>
</template>

<script lang="ts" setup>
import { useRoute } from 'vue-router';

import type BaseHeading from '~/components/base/BaseHeading.vue';
import Editor from '~/components/common/Editor.vue';
import AddContactModal from '~/components/mail/AddContactModal.vue';
import ConversationLetter from '~/components/mail/ConversationLetter.vue';
import MailAssistant from '~/components/mail/MailAssistant.vue';
import MailBody from '~/components/mail/MailBody.vue';
import ScheduleSend from '~/components/mail/ScheduleSend.vue';
import RemindSelect from '~/components/mail/RemindSelect.vue';
import { useMailCompose } from '~/composables/useMailCompose';
import { UNDO_SECONDS, useUndoSend } from '~/composables/useUndoSend';
import SignaturePreview from '~/components/mail/SignaturePreview.vue';
import { useAsync } from '~/composables/useAsync';
import { textOf, useMailDraft } from '~/composables/useMailDraft';
import type { Deal } from '~/types/deal';
import type { PaginatedResponse } from '~/types/generics';
import type { Email, MailDraft, MailFolder, Template, Transporter } from '~/types/mail';
import { printLetter, textAsHtml } from '~/utils/letterDocument';
import { addressesOf, letterParts, replySubject } from '~/utils/mailView';

definePageMeta({
    authRoute: true,
    layout: 'account',
    verbose: 'Письмо',
    subject: 'Mail'
});

useHead({
    title: 'Письмо'
});

const props = defineProps<{
    email?: Email;
    /** the list has a letter before / after this one (the arrows of the drawer) */
    hasPrev?: boolean;
    hasNext?: boolean;
    /** opened over the list: «Закрыть» */
    closable?: boolean;
}>();

const emits = defineEmits<{
    /** the letter left the folder shown (spam, not spam, restored, archived, deleted) */
    (e: 'changed', id: number): void;
    (e: 'linked', id: number): void;
    /** the previous (-1) / next (1) letter of the list */
    (e: 'navigate', step: number): void;
    (e: 'close'): void;
    /** letters of the conversation became read when it was opened */
    (e: 'read', ids: number[]): void;
    /** the flag, the responsible or the reminder of letters changed */
    (e: 'marked', ids: number[], marks: Partial<Email>): void;
}>();

const compose = useMailCompose();
const undo = useUndoSend();
// a button of the toolbar
const tool = 'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-700 hover:bg-muted-100 disabled:opacity-30 dark:text-muted-200 dark:hover:bg-muted-700';
// the panel under the toolbar: «Ответственный» / «Напомнить, если не ответят»
const panel = ref<'responsible' | 'remind' | null>(null);
const staff = ref<{ id: number; username: string }[]>([]);
const replyOpen = ref(false);
const remindDays = ref<number | null>(null);
const QUICK_REPLIES = ['Спасибо, получили!', 'Хорошо, договорились.', 'Посмотрим и ответим в ближайшее время.', 'Подтверждаем.'];

type Reply = { to: string[]; cc_all: string[] };

const route = useRoute();
const mailService = useService('emails', {auth: true});
const templateService = useService('emails/templates', {auth: true});
const folderService = useService('emails/folders', {auth: true});
const draftService = useService('emails/drafts', {auth: true});
const transporterService = useService('emails/transporters', {auth: true});
const dealService = useService('deals', {auth: true});
const contactService = useService('contacts', {auth: true});

const toast = useToast('GlobalToast');
const { data: email, run } = useAsync<Email & { reply?: Reply }>(props.email ? props.email : {to: [], cc: []});
// pictures of the letter itself (cid:), read from the mail server when the letter is opened
const inline = ref<Record<string, string>>({});
// pictures from the internet are shown at once for clients' letters and ours; others on request
const trusted = computed(() => !!(email.value?.outgoing || email.value?.client?.contact || email.value?.client?.company));
const thread = ref<Email[]>([]);
// «Вся переписка»: the other letters of the conversation, the newest first
const others = computed(() => thread.value.filter((letter) => letter.id !== email.value?.id).slice().reverse());
const folders = ref<MailFolder[]>([]);
const choosingFolder = ref(false);
const newFolder = ref('');
const archiving = ref(false);
const { data: templates, isLoading: templatesLoading, run: runTemplates } = useAsync<Template[]>([]);
const { data: deals, run: runDeals } = useAsync<PaginatedResponse<Deal>>({
    data: [],
});
const { data: transporters, run: runTransporters } = useAsync<Transporter[]>([]);
const { runAsync, isLoading: sending } = useAsync();

const emailSubject = ref();
const emailBody = ref<string>('');
const detailsRef = ref();
const choosingDeal = ref(false);
// The deal picked in «Привязать»: the letter goes into its history (and the reply too)
const selectedDeal = ref<Deal>();
/** A row of «Контакты» (GET /contacts): a contact (ctr_agent) or a company. */
type LinkTarget = {
    id: number;
    type?: 'ctr_agent' | 'company';
    name?: string;
    username?: string;
    emails?: string[];
    phones?: string[];
    company?: { id: number; name: string } | null;
};
const selectedContact = ref<LinkTarget>();
const contacts = ref<LinkTarget[]>([]);
// a company picked in «Привязать»: the new contact of the sender is made in it (AddContactModal)
const linkCompany = ref<{ id: number; name: string } | null>(null);
const linkContactModal = useModal('LinkContactModal');
const linkBusy = ref(false);
const lastTemplate = ref<Template>();
// "" = the shared mailbox; the user's own mailbox when there is one, as before
const transporterId = ref('');
const replyAll = ref(false);
const cc = ref('');
const bcc = ref('');
const showBcc = ref(false);
const editorRef = ref<InstanceType<typeof Editor>>();
const withQuote = ref(true);
const withSignature = ref(true);

/** The sender, or for a letter we sent its recipients (the server works it out, our own addresses left out). */
const replyTo = computed<string[]>(() => {
    const fromServer = email.value?.reply?.to;
    if (fromServer?.length) return fromServer;
    return email.value?.from ? [email.value.from] : [];
});
const ccAll = computed<string[]>(() => email.value?.reply?.cc_all ?? []);

watch(replyAll, (all) => {
    const current = cc.value.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
    cc.value = all
        ? [...new Set([...current, ...ccAll.value])].join(', ')
        : current.filter((address) => !ccAll.value.includes(address.toLowerCase())).join(', ');
});

/** The reply as it is written, for the draft («Черновики»). */
function replyFields() {
    return {
        transporter_id: transporterId.value || null,
        to: replyTo.value,
        cc: addressesOf([cc.value]),
        bcc: addressesOf([bcc.value]),
        subject: emailSubject.value ?? '',
        body: emailBody.value,
        deal_id: selectedDeal.value?.id ?? null,
        reply_to_email_id: email.value?.id ?? null,
        with_signature: withSignature.value,
        quote: withQuote.value,
        remind_days: remindDays.value,
    };
}

// the reply is kept as a draft while it is written (its subject is filled in: only what the user wrote counts)
const draft = useMailDraft(replyFields, editorRef as any, {
    meaningful: (fields) => !!(textOf(fields.body) || fields.cc?.length || fields.bcc?.length),
});
watch([emailBody, cc, bcc, emailSubject, transporterId, withQuote, withSignature, remindDays], () => draft.touch());

/** «Ответить»: the reply form opens (and starts keeping its draft). */
function openReply() {
    detailsRef.value?.setAttribute('open', '');
    draft.start();
}

function openReplyAll() {
    replyAll.value = true;
    openReply();
}

function onReplyToggle(e: Event) {
    replyOpen.value = (e.target as HTMLDetailsElement).open;
    if (replyOpen.value) draft.start();
}

/** «Быстрый ответ»: the phrase goes into the reply, which opens (sent by «Отправить»). */
function quickReply(phrase: string) {
    const text = phrase.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);
    emailBody.value = `<p>${text}</p>` + (textOf(emailBody.value) ? emailBody.value : '');
    openReply();
}

/** «Переслать»: the new letter in the window over the list. */
function forward() {
    if (email.value?.id) compose.open({ forward: email.value.id });
}

/** The letters a mark is put on: the conversation when the list shows it as one row. */
function markIds(): number[] {
    const ids = thread.value.map((letter) => letter.id);
    return ids.length ? ids : [email.value.id];
}

async function toggleFlag() {
    const flagged = !email.value.flagged;
    const result = await promiseResult(mailService.patch('flag', { ids: [email.value.id], flagged }).exec());
    if (!result.ok) return toast.show({ message: result.error.message, type: 'error', timeout: 4000 });
    email.value.flagged = flagged;
    emits('marked', [email.value.id], { flagged });
}

function togglePanel(name: 'responsible' | 'remind') {
    panel.value = panel.value === name ? null : name;
}

watch(panel, async (name) => {
    if (name !== 'responsible' || staff.value.length) return;
    const result = await promiseResult(mailService.get<{ id: number; username: string }[]>('staff').exec());
    if (result.ok) staff.value = result.value ?? [];
});

async function setResponsible(value: string) {
    const ids = markIds();
    const result = await promiseResult(mailService.patch<{ responsible: { id: number; username: string } | null }>('responsible', { ids, user_id: value ? Number(value) : null }).exec());
    if (!result.ok) return toast.show({ message: result.error.message, type: 'error', timeout: 4000 });
    email.value.responsible = result.value?.responsible ?? null;
    panel.value = null;
    toast.show({ message: email.value.responsible ? `Ответственный: ${email.value.responsible.username}` : 'Ответственного нет', type: 'success', timeout: 3000 });
    emits('marked', ids, { responsible: email.value.responsible });
}

async function setRemind(days: number | null) {
    const result = await promiseResult(mailService.patch<{ remind_at: string | null }>(`${email.value.id}/remind`, { days }).exec());
    if (!result.ok) return toast.show({ message: result.error.message, type: 'error', timeout: 4000 });
    email.value.remind_at = result.value?.remind_at ?? null;
    panel.value = null;
    toast.show({ message: email.value.remind_at ? `Напомню ${dayText(email.value.remind_at)}, если не ответят` : 'Напоминания нет', type: 'success', timeout: 3000 });
}

function dayText(value?: string | null): string {
    return value ? new Date(value).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
}

/** Keys as in a mail service, while the letter is open over the list and nothing is typed. */
function onKey(e: KeyboardEvent) {
    if (!props.closable || compose.state.value || !email.value?.id || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, select, [contenteditable='true'], .ck-content") || document.querySelector("[role='dialog']")) return;
    if (replyOpen.value) return;
    const action: Record<string, () => void> = {
        KeyR: () => (e.shiftKey ? openReplyAll() : openReply()),
        KeyF: forward,
        KeyI: toggleFlag,
        KeyE: () => { if (!email.value.deleted_at && !email.value.is_spam) toggleArchive(); },
        Delete: () => { if (!email.value.deleted_at) removeLetter(); },
    };
    const run = action[e.code];
    if (!run) return;
    e.preventDefault();
    run();
}

onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

/** Sends the reply now, or at `sendAt` («Отправить позже»). */
async function submitReply(form: HTMLFormElement, sendAt?: string) {
    // a draft save under way ends first: its files go with the draft, the others with the form
    await draft.settle();
    const formData = new FormData(form);
    if (!String(formData.get('cc[]') ?? '').trim()) formData.delete('cc[]');
    if (!String(formData.get('bcc[]') ?? '').trim()) formData.delete('bcc[]');
    if (!formData.get('transporter_id')) formData.delete('transporter_id');
    formData.append('body', emailBody.value);
    formData.append('reply_to_email_id', String(email.value.id));
    formData.append('quote', withQuote.value ? 'true' : 'false');
    formData.append('with_signature', withSignature.value ? 'true' : 'false');
    if (selectedDeal.value?.id) formData.append('deal_id', String(selectedDeal.value.id));
    if (draft.draftId.value) formData.append('draft_id', String(draft.draftId.value));
    if (sendAt) formData.append('send_at', sendAt);
    // sent now: it waits a few seconds, «Отменить» takes it back
    else formData.append('undo_seconds', String(UNDO_SECONDS));
    if (remindDays.value) formData.append('remind_days', String(remindDays.value));
    const result = await promiseResult(runAsync(mailService.create(formData).exec()));
    if (!result.ok) {
        draft.resume();
        return toast.show({message: result.error.message, type: 'error', timeout: 5000});
    }
    draft.sent();
    const scheduled = (result.value as { scheduled?: boolean; draft?: MailDraft })?.scheduled;
    if (!sendAt && undo.started(result.value, emailSubject.value?.trim() ?? '')) {
        form.reset();
        emailBody.value = '';
        return navigateTo('/mails');
    }
    toast.show({
        message: scheduled
            ? `Письмо уйдёт ${new Date(sendAt as string).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}: оно в «Черновиках»`
            : 'Письмо отправлено',
        type: 'success',
        timeout: 4000,
    });
    form.reset();
    emailBody.value = '';
    navigateTo('/mails');
}

function onSend(e: Event) {
    return submitReply(e.target as HTMLFormElement);
}

function onSchedule(at: string) {
    const form = detailsRef.value?.closest('form') as HTMLFormElement | null;
    if (form) submitReply(form, at);
}

async function discardDraft() {
    await draft.discard();
    emailBody.value = '';
    cc.value = '';
    bcc.value = '';
    toast.show({message: 'Черновик удалён', type: 'success', timeout: 3000});
    detailsRef.value?.removeAttribute('open');
}

/** A reply written before and not sent: the form shows it again. */
async function restoreDraft(id: number) {
    const result = await promiseResult(draftService.find<MailDraft[]>().exec());
    if (!result.ok) return;
    const saved = (result.value ?? []).find((d) => d.reply_to_email_id === id && d.status === 'draft');
    if (!saved) return;
    draft.adopt(saved);
    emailBody.value = saved.body ?? '';
    cc.value = (saved.cc ?? []).join(', ');
    bcc.value = (saved.bcc ?? []).join(', ');
    showBcc.value = !!saved.bcc?.length;
    if (saved.subject) emailSubject.value = saved.subject;
    if (saved.transporter_id) transporterId.value = String(saved.transporter_id);
    withQuote.value = saved.quote !== false;
    withSignature.value = saved.with_signature !== false;
    remindDays.value = saved.remind_days ?? null;
    await nextTick();
    openReply();
}

function lettersWord(n: number) {
    const last = n % 10;
    const tens = n % 100;
    if (last === 1 && tens !== 11) return 'письмо';
    if (last >= 2 && last <= 4 && (tens < 12 || tens > 14)) return 'письма';
    return 'писем';
}

function openLetter(id: number) {
    navigateTo(`/mails/${id}`);
}

/** The pictures of the letter itself and its conversation, when the letter is there. */
async function loadExtras(letter: Email) {
    const html = letter.html || letter.body || '';
    if (/\bcid:/i.test(html)) {
        const result = await promiseResult(mailService.getNested<Record<string, string>>(letter.id, 'inline').exec());
        if (result.ok) inline.value = result.value ?? {};
    }
    const chain = await promiseResult(mailService.getNested<Email[]>(letter.id, 'thread').exec());
    if (!chain.ok) return;
    thread.value = chain.value ?? [];
    // the whole conversation is on the screen: its other unread letters are read now too (for this user)
    const unread = thread.value.filter((item) => item.id !== letter.id && !item.outgoing && !item.read).map((item) => item.id);
    if (!unread.length) return;
    const marked = await promiseResult(mailService.patch('read', { ids: unread }).exec());
    if (marked.ok) emits('read', unread);
}

// «В папку»

function inFolder(id: number) {
    return !!email.value?.folders?.some((folder) => folder.id === id);
}

async function loadFolders() {
    const result = await promiseResult(folderService.find<MailFolder[]>().exec());
    if (result.ok) folders.value = result.value ?? [];
}

async function toggleFolder(id: number) {
    const inside = inFolder(id);
    const result = await promiseResult(folderService.post(`${id}/letters${inside ? '/remove' : ''}`, { ids: [email.value.id] }).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 4000});
    const folder = folders.value.find((f) => f.id === id);
    email.value.folders = inside
        ? (email.value.folders ?? []).filter((f) => f.id !== id)
        : [...(email.value.folders ?? []), { id, name: folder?.name ?? '' }];
    toast.show({message: inside ? `Письмо убрано из «${folder?.name}»` : `Письмо в папке «${folder?.name}»`, type: 'success', timeout: 3000});
}

async function createFolder() {
    const name = newFolder.value.trim();
    if (!name) return;
    const result = await promiseResult(folderService.create<MailFolder>({ name }).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 4000});
    newFolder.value = '';
    folders.value = [...folders.value, { ...result.value, count: 0 }];
    await toggleFolder(result.value.id);
}

watch(choosingFolder, (open) => {
    if (open) loadFolders();
});

async function toggleArchive() {
    const archived = !email.value.archived;
    archiving.value = true;
    const result = await promiseResult(mailService.patch(`${email.value.id}/${archived ? 'archive' : 'unarchive'}`, {}).exec());
    archiving.value = false;
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 4000});
    email.value.archived = archived;
    toast.show({message: archived ? 'Письмо в архиве' : 'Письмо вернулось во «Входящие»', type: 'success', timeout: 3000});
    emits('changed', email.value.id);
}

async function removeLetter() {
    const result = await promiseResult(mailService.remove(email.value.id).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 4000});
    email.value.deleted_at = new Date().toISOString() as any;
    toast.show({message: 'Письмо в «Удалённых»', type: 'success', timeout: 3000});
    emits('changed', email.value.id);
}

/** «Печать»: the letter with its header, as it looks, on paper or into PDF. */
function onPrint() {
    const letter = email.value;
    const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
    const rows = [
        ['От', letter.from_name ? `${letter.from_name} <${letter.from}>` : letter.from ?? ''],
        ['Кому', (letter.to ?? []).map((r) => r.value).join(', ')],
        ['Копия', (letter.cc ?? []).map((r) => r.value).join(', ')],
        ['Дата', letter.sent_at ? new Date(letter.sent_at).toLocaleString('ru') : ''],
    ].filter(([, value]) => value);
    const header = `<div class="crm-print-header"><h1>${escape(letter.subject ?? '')}</h1>`
        + rows.map(([label, value]) => `<div><b>${label}:</b> ${escape(String(value))}</div>`).join('')
        + ((letter.files ?? []).length ? `<div><b>Вложения:</b> ${escape((letter.files ?? []).map((f) => f.name).join(', '))}</div>` : '')
        + '</div>';
    const parts = letterParts(letter);
    const body = parts.html ? parts.main + parts.quote : textAsHtml([parts.main, parts.quote].filter(Boolean).join('\n\n'));
    printLetter(body, header, inline.value);
}

function onTemplateChange(e: Event) {
    const target = e.target as HTMLFormElement;
    const template = templates.value.find((t) => t.id === Number(target.value));
    // let body = emailBody.value;
    // if (lastTemplate.value) body = body.slice(lastTemplate.value.template_body.length);
    if (template) {
        emailBody.value = template.template_body + emailBody.value;
        emailSubject.value = template.subject;
        lastTemplate.value = template;
    }
}

const onDealInput = debounce((e: Event) => {
    const target = (e.target as HTMLInputElement);
    runDeals(dealService.find({ label: target.value }).exec());
}, 300);

/** Contacts and companies for «Привязать»: the latest ones, or those matching the text (q needs a character). */
async function findLinkTargets(text = '') {
    const result = await promiseResult(contactService.find(text ? { q: text, limit: 20 } : { limit: 20 }).exec());
    if (result.ok) contacts.value = (result.value as any)?.data ?? [];
}

const onContactInput = debounce((e: Event) => findLinkTargets((e.target as HTMLInputElement).value?.trim()), 300);

function contactSublabel(contact: LinkTarget) {
    if (contact.type === 'company') return 'компания — создать в ней контакт';
    return contact.company?.name ?? contact.emails?.[0] ?? contact.phones?.[0] ?? '';
}

// a company: the sender becomes a new contact of it (the modal), then the letter is linked to that contact
watch(selectedContact, (picked) => {
    if (picked?.type !== 'company') return;
    linkCompany.value = { id: picked.id, name: picked.name ?? '' };
    selectedContact.value = undefined;
    linkContactModal.open();
});

async function onContactCreated(created: { id: number; username: string }[]) {
    const contact = created?.[0];
    if (!contact) return;
    selectedContact.value = { id: contact.id, type: 'ctr_agent', name: contact.username };
    await onLink();
}

/** The client's address of the letter: its sender (a letter we sent: the first recipient). */
const counterpart = computed(() => email.value?.outgoing ? (email.value?.to?.[0]?.value ?? '') : (email.value?.from ?? ''));

/** «Привязать»: the letter into the chosen deal and / or its sender to the chosen contact. */
async function onLink() {
    if (!selectedDeal.value && !selectedContact.value) return;
    linkBusy.value = true;
    const result = await promiseResult(mailService.post(`${email.value.id}/link`, {
        ...(selectedDeal.value?.id ? { deal_id: selectedDeal.value.id } : {}),
        ...(selectedContact.value?.id ? { contact_id: selectedContact.value.id } : {}),
    }).exec());
    linkBusy.value = false;
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 5000});
    const linked = result.value as { deal?: { display_id: number; label: string } | null; contact?: { username: string } | null; letters?: number };
    const parts = [
        linked?.deal ? `в сделку №${linked.deal.display_id} ${linked.deal.label}` : '',
        linked?.contact ? `к контакту ${linked.contact.username}` : '',
    ].filter(Boolean);
    toast.show({message: `Письмо привязано ${parts.join(' и ')}`, type: 'success', timeout: 4000});
    choosingDeal.value = false;
    selectedContact.value = undefined;
    run(mailService.get(email.value.id).exec());
    emits('linked', email.value.id);
}

function toggleEditor() {
    detailsRef.value.removeAttribute('open');
}

async function markAsSpam() {
    const result = await promiseResult(mailService.patch(`${email.value.id}/mark-as-spam`, '').exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 3000});
    email.value.is_spam = true;
    emits('changed', email.value.id);
}

async function markAsNotSpam() {
    const result = await promiseResult(mailService.patch(`${email.value.id}/not-spam`, {}).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 3000});
    email.value.is_spam = false;
    toast.show({message: 'Письмо перенесено во «Входящие»', type: 'success', timeout: 3000});
    emits('changed', email.value.id);
}

async function restore() {
    const result = await promiseResult(mailService.patch(`${email.value.id}/restore`, {}).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: 'error', timeout: 3000});
    email.value.deleted_at = null;
    toast.show({message: 'Письмо восстановлено', type: 'success', timeout: 3000});
    emits('changed', email.value.id);
}

watchEffect(() => {
    if (email.value?.subject) emailSubject.value = replySubject(email.value.subject);
});

watch(transporters, (list) => {
    if (list?.length && transporterId.value === '') transporterId.value = String(list[0].id);
});

watchEffect(() => {
    if (choosingDeal.value && !deals.value.data.length) runDeals(dealService.find().exec());
});

watch(choosingDeal, (open) => {
    if (open && !contacts.value.length) findLinkTargets();
});

onMounted(async () => {
    // the whole letter (its HTML part, deals, client, whom to reply): the list carries only the short form
    const id = props.email?.id ?? route.params.id;
    if (id) {
        await run(mailService.get(id as string).exec());
        if (email.value?.id) {
            loadExtras(email.value);
            restoreDraft(email.value.id);
        }
    }
    runTemplates(templateService.find().exec());
    runTransporters(transporterService.find().exec());
});

</script>

<style>
/* the letter itself is shown in its own frame (components/mail/MailBody.vue) with its own design */
</style>
