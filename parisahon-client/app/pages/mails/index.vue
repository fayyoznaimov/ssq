<template>
    <div class="flex flex-col gap-8">
        <div class="flex flex-col gap-4 lg:flex-row lg:items-start">
            <!-- the folders, as a mail service has them: a column on a computer, a row that scrolls on a phone -->
            <aside class="flex shrink-0 flex-col gap-3 lg:sticky lg:top-4 lg:w-60">
                <BaseButton color="primary" class="w-full" title="Написать письмо (N)" @click="compose.open()">
                    <Icon name="ph:pencil-simple-line" class="size-5 me-1" />
                    Написать письмо
                </BaseButton>
                <nav class="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
                    <button
                        v-for="item of systemFolders"
                        :key="item.value"
                        type="button"
                        class="flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors"
                        :class="filters.direction === item.value ? 'bg-primary-600/10 font-medium text-primary-700 dark:bg-primary-600/30 dark:text-primary-100' : 'text-muted-700 hover:bg-muted-100 dark:text-muted-200 dark:hover:bg-muted-700'"
                        @click="openDirection(item.value)"
                    >
                        <Icon :name="item.icon" class="size-5 shrink-0" />
                        <span class="whitespace-nowrap lg:flex-1 lg:text-left">{{ item.label }}</span>
                        <span
                            v-if="item.count"
                            class="rounded-full px-1.5 text-xs font-semibold leading-5"
                            :class="item.strong ? 'bg-primary-600 text-white' : 'text-muted-500 dark:text-muted-400'"
                        >{{ item.count }}</span>
                    </button>
                </nav>
                <!-- «Мои папки»: the user's own folders (a letter put in one stays in its folder of the mail too) -->
                <section class="flex flex-col gap-1 lg:border-t lg:border-muted-200 lg:pt-3 lg:dark:border-muted-700">
                    <div class="flex items-center justify-between gap-2 px-3">
                        <p class="text-[11px] font-semibold uppercase tracking-wide text-muted-400">Мои папки</p>
                        <button v-if="!creatingFolder" type="button" class="text-xs text-primary-600 hover:underline dark:text-primary-300" title="Новая папка" @click="startFolder()">+ Новая</button>
                    </div>
                    <nav v-if="folders.length" class="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
                        <button
                            v-for="folder of folders"
                            :key="folder.id"
                            type="button"
                            class="flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors"
                            :class="filters.direction === 'folder' && folderId === folder.id ? 'bg-primary-600/10 font-medium text-primary-700 dark:bg-primary-600/30 dark:text-primary-100' : 'text-muted-700 hover:bg-muted-100 dark:text-muted-200 dark:hover:bg-muted-700'"
                            @click="openFolder(folder.id)"
                        >
                            <Icon name="ph:folder" class="size-5 shrink-0" />
                            <span class="max-w-[10rem] truncate lg:max-w-none lg:flex-1 lg:text-left">{{ folder.name }}</span>
                            <span class="text-xs text-muted-500 dark:text-muted-400">{{ folder.count }}</span>
                        </button>
                    </nav>
                    <form v-if="creatingFolder" class="flex flex-wrap items-center gap-1 px-1" @submit.prevent="createFolder">
                        <input
                            v-model="folderName"
                            maxlength="80"
                            placeholder="Название папки"
                            class="min-w-0 flex-1 rounded-md border border-muted-300 bg-transparent px-2 py-1 text-sm text-muted-900 outline-none dark:border-muted-600 dark:text-white"
                        >
                        <BaseButton size="sm" type="submit" color="primary" :disabled="!folderName.trim()">{{ renamingFolder ? 'Сохранить' : 'Создать' }}</BaseButton>
                        <BaseButton size="sm" variant="pastel" @click="creatingFolder = false; renamingFolder = false">Отмена</BaseButton>
                    </form>
                    <div v-if="filters.direction === 'folder' && currentFolder && !creatingFolder" class="flex gap-3 px-3 text-xs">
                        <button type="button" class="text-muted-500 hover:underline dark:text-muted-300" @click="startFolder(currentFolder)">Переименовать</button>
                        <button type="button" class="text-rose-600 hover:underline dark:text-rose-400" @click="removeFolder(currentFolder)">Удалить папку</button>
                    </div>
                </section>
                <div class="flex flex-wrap gap-1 lg:flex-col lg:border-t lg:border-muted-200 lg:pt-3 lg:dark:border-muted-700">
                    <button type="button" class="inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-600 lg:px-3 hover:bg-muted-100 dark:text-muted-300 dark:hover:bg-muted-700" @click="() => fetchEmails(true)">
                        <Icon name="ph:arrows-clockwise" class="size-4" />Синхронизировать
                    </button>
                    <NuxtLink to="/mails/settings" class="inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-600 lg:px-3 hover:bg-muted-100 dark:text-muted-300 dark:hover:bg-muted-700">
                        <Icon name="ph:gear" class="size-4" />Настройки почты
                    </NuxtLink>
                    <button type="button" class="hidden items-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted-600 hover:bg-muted-100 dark:text-muted-300 dark:hover:bg-muted-700 lg:inline-flex" @click="showKeys = !showKeys">
                        <Icon name="ph:keyboard" class="size-4" />Горячие клавиши
                    </button>
                    <dl v-if="showKeys" class="hidden grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-3 text-xs text-muted-500 dark:text-muted-400 lg:grid">
                        <template v-for="key of HOTKEYS" :key="key[0]">
                            <dt class="font-mono text-muted-700 dark:text-muted-200">{{ key[0] }}</dt>
                            <dd>{{ key[1] }}</dd>
                        </template>
                    </dl>
                </div>
            </aside>
            <div class="flex min-w-0 flex-1 flex-col gap-3">
                <!-- «Поиск»: always on screen; the other filters behind the funnel -->
                <div class="flex flex-wrap items-center gap-2">
                    <form class="relative min-w-[12rem] flex-1" role="search" @submit.prevent="onSearchNow">
                        <Icon name="ph:magnifying-glass" class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-400" />
                        <input
                            ref="searchRef"
                            v-model="search"
                            type="search"
                            placeholder="Поиск: отправитель, тема, текст письма, имя файла"
                            class="w-full rounded-md border border-muted-300 bg-white py-2 pl-9 pr-3 text-sm text-muted-900 outline-none focus:border-primary-500 dark:border-muted-600 dark:bg-muted-800 dark:text-white"
                            @input="onSearchInput"
                            @keydown.esc="clearSearch"
                        >
                    </form>
                    <form class="flex" @submit.prevent="() => { currentPage = 1; fetchEmails(); }">
                <TairoPopover
                    fixed
                    size="2md"
                >
                    <BaseButton><Icon name="ph:funnel" /></BaseButton>
                    <template #content="{close}">
                        <div class="flex flex-col sm:flex-row gap-4 p-4">
                            <section class="sm:max-w-[16rem] w-full">
                                <ul class="flex flex-col gap-1">
                                    <li class="w-full">
                                        <input
                                            :id="'preset-' + Preset.All"
                                            v-model="preset"
                                            type="radio"
                                            name="preset"
                                            :value="Preset.All"
                                            class="apperance-none opacity-0 h-0 absolute -z-10 peer"
                                            checked
                                            @change="onPresetSelect(close, $event)"
                                        >
                                        <label
                                            :for="'preset-' + Preset.All"
                                            class="nui-button nui-button-medium nui-button-rounded nui-button-pastel dark:text-primary-200 hover:bg-primary-600/10 dark:hover:bg-primary-600/40 hover:text-primary-600 dark:peer-checked:bg-primary-600/40 dark:peer-checked:text-primary-200 peer-checked:bg-primary-600/10 peer-checked:text-primary-600 w-full justify-start"
                                        >
                                            Все письма 
                                        </label>
                                    </li>
                                    <li class="w-full">
                                        <input
                                            :id="'preset-' + Preset.Unread"
                                            v-model="preset"
                                            type="radio"
                                            name="preset"
                                            :value="Preset.Unread"
                                            class="apperance-none opacity-0 h-0 absolute -z-10 peer"
                                            @change="onPresetSelect(close, $event)"
                                        >
                                        <label
                                            :for="'preset-' + Preset.Unread"
                                            class="nui-button nui-button-medium nui-button-rounded nui-button-pastel dark:text-primary-200 hover:bg-primary-600/10 dark:hover:bg-primary-600/40 hover:text-primary-600 dark:peer-checked:bg-primary-600/40 dark:peer-checked:text-primary-200 peer-checked:bg-primary-600/10 peer-checked:text-primary-600 w-full justify-start"
                                        >
                                            Непрочитанные письма 
                                        </label>
                                    </li>
                                    <li class="w-full">
                                        <input
                                            :id="'preset-' + Preset.Read"
                                            v-model="preset"
                                            type="radio"
                                            name="preset"
                                            :value="Preset.Read"
                                            class="apperance-none opacity-0 h-0 absolute -z-10 peer"
                                            @change="onPresetSelect(close, $event)"
                                        >
                                        <label
                                            :for="'preset-' + Preset.Read"
                                            class="nui-button nui-button-medium nui-button-rounded nui-button-pastel dark:text-primary-200 hover:bg-primary-600/10 dark:hover:bg-primary-600/40 hover:text-primary-600 dark:peer-checked:bg-primary-600/40 dark:peer-checked:text-primary-200 peer-checked:bg-primary-600/10 peer-checked:text-primary-600 w-full justify-start"
                                        >
                                            Прочитанные письма
                                        </label>
                                    </li>
                                    <li class="w-full">
                                        <input
                                            :id="'preset-' + Preset.WithDeal"
                                            v-model="preset"
                                            type="radio"
                                            name="preset"
                                            :value="Preset.WithDeal"
                                            class="apperance-none opacity-0 h-0 absolute -z-10 peer"
                                            @change="onPresetSelect(close, $event)"
                                        >
                                        <label
                                            :for="'preset-' + Preset.WithDeal"
                                            class="nui-button nui-button-medium nui-button-rounded nui-button-pastel dark:text-primary-200 hover:bg-primary-600/10 dark:hover:bg-primary-600/40 hover:text-primary-600 dark:peer-checked:bg-primary-600/40 dark:peer-checked:text-primary-200 peer-checked:bg-primary-600/10 peer-checked:text-primary-600 w-full justify-start"
                                        >
                                            Письма со сделками
                                        </label>
                                    </li>
                                    <li class="w-full">
                                        <input
                                            :id="'preset-' + Preset.WithoutDeal"
                                            v-model="preset"
                                            type="radio"
                                            name="preset"
                                            :value="Preset.WithoutDeal"
                                            class="apperance-none opacity-0 h-0 absolute -z-10 peer"
                                            @change="onPresetSelect(close, $event)"
                                        >
                                        <label
                                            :for="'preset-' + Preset.WithoutDeal"
                                            class="nui-button nui-button-medium nui-button-rounded nui-button-pastel dark:text-primary-200 hover:bg-primary-600/10 dark:hover:bg-primary-600/40 hover:text-primary-600 dark:peer-checked:bg-primary-600/40 dark:peer-checked:text-primary-200 peer-checked:bg-primary-600/10 peer-checked:text-primary-600 w-full justify-start"
                                        >
                                            Письма без сделок
                                        </label>
                                    </li>
                                </ul>
                            </section>
                            <div class="flex items-start flex-col gap-2 w-full px-2 overflow-hidden">
                                <BaseInput
                                    v-model="filters.from"
                                    placeholder="От кого"
                                    :classes="{wrapper: 'w-full'}"
                                />
                                <BaseInput
                                    v-model="filters.subject"
                                    placeholder="Тема"
                                    :classes="{wrapper: 'w-full'}"
                                />
                                <BaseInput
                                    v-model="filters.dealLabel"
                                    placeholder="Название сделки"
                                    :classes="{wrapper: 'w-full'}"
                                />
                                <DatePicker 
                                    v-model="filters.dates"
                                    format="dd-MM-yyyy" 
                                    range
                                    text-input
                                    vertical 
                                    :preset-dates="presetDates" 
                                    auto-apply 
                                    :enable-time-picker="false"
                                    model-type="yyyy-MM-dd"
                                    :teleport="true"
                                    :dark="isDarkMode"
                                >
                                    <template #dp-input="{ onInput, value, onBlur, onPaste }">
                                        <BaseInput
                                            :value="value"
                                            placeholder="За все время"
                                            @input="onInput"
                                            @blur="onBlur"
                                            @paste="onPaste"
                                        />
                                    </template>
                                </DatePicker>
                                <BaseListbox 
                                    v-model="filters.stages" 
                                    :items="stages"
                                    :properties="{label: 'name', value: 'id' }" 
                                    multiple
                                    :fixed="true" 
                                    placeholder="Все этапы"
                                    :multiple-label="(value, prop) => {
                                        if (!value.length) return;
                                        else return `${value.map(v => v[prop]).join(', ')}`;
                                    }"
                                    name="stages"
                                />
                                <div class="relative w-full">
                                    <span class="absolute top-1/2 left-3 -translate-y-1/2 z-10 text-sm text-muted-900 dark:text-white">Непрочитанные: </span>
                                    <BaseSelect
                                        v-model="filters.read"
                                        :classes="{wrapper: 'w-full', select: '!pl-32'}"
                                    >
                                        <option value="">
                                            Не учитывать
                                        </option>
                                        <option value="yes">
                                            Да
                                        </option>
                                        <option value="no">
                                            Нет
                                        </option>
                                    </BaseSelect>
                                </div>
                                <div class="relative w-full">
                                    <span class="absolute top-1/2 left-3 -translate-y-1/2 z-10 text-sm text-muted-900 dark:text-white">Сделки: </span>
                                    <BaseSelect
                                        v-model="filters.withDeal"
                                        :classes="{wrapper: 'w-full', select: '!pl-[4.5rem]'}"
                                    >
                                        <option value="">
                                            Не учитывать
                                        </option>
                                        <option value="yes">
                                            Да
                                        </option>
                                        <option value="no">
                                            Нет
                                        </option>
                                    </BaseSelect>
                                </div>
                                <div class="relative w-full">
                                    <span class="absolute top-1/2 left-3 -translate-y-1/2 z-10 text-sm text-muted-900 dark:text-white">Вложения: </span>
                                    <BaseSelect
                                        v-model="filters.withAttachments"
                                        :classes="{wrapper: 'w-full', select: '!pl-[5.5rem]'}"
                                    >
                                        <option value="">
                                            Не учитывать
                                        </option>
                                        <option value="yes">
                                            Да
                                        </option>
                                        <option value="no">
                                            Нет
                                        </option>
                                    </BaseSelect>
                                </div>
                            
                                <BaseButton type="submit">
                                    Применить
                                </BaseButton>
                            </div>
                        </div>
                    </template>
                </TairoPopover>
                    </form>
                <BaseAutocomplete
                    v-if="seesAllMail"
                    class="w-full sm:w-56"
                    v-model="filters.email_to"
                    :items="agentEmails.data"
                    :loading="agentEmailsLoading"
                    :display-value="(email: AgentEmail) => email.value"
                    :properties="{ value: 'id', label: 'value' }"
                    placeholder="Почты агентов"
                    clearable
                    size="md"
                    dropdown
                    :classes="[{input: 'border-none !outline-none !rounded-b-none rounded-t-md'}, 'w-auto']" 
                    @change="onEmailChange"
                    @input="onEmailInput"
                />
                </div>
        <!-- how the copying of the mailboxes goes: a letter that cannot be loaded no longer stops the mail silently -->
        <div
            v-if="syncStatus && (!syncStatus.ok || syncStatus.last_success_at)"
            class="flex flex-wrap items-center gap-2 text-xs"
            :class="syncStatus.ok ? 'text-muted-500 dark:text-muted-400' : 'text-amber-600 dark:text-amber-400'"
        >
            <Icon :name="syncStatus.ok ? 'ph:check-circle' : 'ph:warning'" class="size-4" />
            <span v-if="syncStatus.last_success_at">Почта загружена: {{ formatter.format(new Date(syncStatus.last_success_at)) }}.</span>
            <span v-else>Почта ещё не загружалась без ошибок.</span>
            <span v-for="error of syncStatus.errors" :key="`${error.account}|${error.mailbox}`">{{ error.mailbox === '*' ? '' : `${error.account ? `${error.account}, п` : 'П'}апка ${error.mailbox}: ` }}{{ error.message.replace(/\.$/, '') }}.</span>
            <span v-if="syncStatus.failing.length">Не загружаются писем: {{ syncStatus.failing.length }} (попробуем ещё раз).</span>
            <span v-if="syncStatus.skipped.length">Писем загружено без содержимого: {{ syncStatus.skipped.length }} — их можно прочитать в почтовой программе.</span>
        </div>
        <!-- «От клиентов» / «Неразобранные» (newsletters, a new client's first letter: «Привязать» in the letter) / «Все» -->
        <div
            v-if="filters.direction === 'incoming' && !search.trim()"
            class="flex flex-wrap items-center gap-2"
        >
            <BaseButton
                v-for="tab of clientTabs"
                :key="tab.value"
                size="sm"
                rounded="md"
                :variant="clientTab === tab.value ? 'solid' : 'pastel'"
                :color="clientTab === tab.value ? 'primary' : 'default'"
                @click="setClientTab(tab.value)"
            >
                {{ tab.label }}
                <span
                    v-if="tab.value === 'unsorted' && unsortedUnread > 0"
                    class="ms-1 rounded-full bg-amber-500 px-1.5 text-[11px] leading-4 text-white"
                    :title="`Непрочитанных: ${unsortedUnread}`"
                >{{ unsortedUnread }}</span>
            </BaseButton>
            <span v-if="clientTab === 'unsorted'" class="text-xs text-muted-500 dark:text-muted-400">
                Письма без контакта и сделки: откройте письмо и нажмите «Привязать»
            </span>
        </div>
        <!-- «Черновики»: letters being written and those set to go later -->
        <main v-if="filters.direction === 'drafts'">
            <div class="text-sm border border-muted-200 dark:border-muted-700 rounded-md overflow-hidden bg-white dark:bg-muted-800">
                <BasePlaceload v-show="draftsLoading" class="h-2 w-full" />
                <div v-if="!draftsLoading && !drafts.length" class="py-4 px-3 text-center text-muted-500 dark:text-muted-400">
                    Черновиков нет: письмо, которое вы начали писать, сохраняется здесь само
                </div>
                <ul class="divide-y divide-muted-200 dark:divide-muted-700">
                    <li v-for="item of drafts" :key="item.id" class="flex items-start gap-3 px-3 py-2.5 hover:bg-muted-50 dark:hover:bg-muted-900">
                        <NuxtLink :to="`/mails/new?draft=${item.id}`" class="mail-cols min-w-0 flex-1">
                            <div class="flex min-w-0 flex-col">
                                <span class="truncate text-muted-900 dark:text-white">{{ [...(item.to ?? []), ...(item.cc ?? [])].join(', ') || '(без адреса)' }}</span>
                                <span
                                    class="truncate text-xs"
                                    :class="item.status === 'failed' ? 'text-rose-600 dark:text-rose-400' : item.status === 'draft' ? 'text-muted-500 dark:text-muted-400' : 'text-primary-600 dark:text-primary-300'"
                                    :title="item.error ?? ''"
                                >{{ draftStatus(item) }}</span>
                            </div>
                            <span class="line-clamp-1 min-w-0 break-words">
                                <span class="text-muted-900 dark:text-white">{{ item.subject?.trim() || '(без темы)' }}</span>
                                <span v-if="draftSnippet(item)" class="text-muted-500 dark:text-muted-400"> — {{ draftSnippet(item) }}</span>
                                <Icon v-if="item.files?.length || item.forward_of_email_id" name="ph:paperclip" class="size-4 ms-1 text-muted-400 align-[-3px]" />
                            </span>
                            <span class="hidden lg:block text-right text-xs text-muted-500 dark:text-muted-400">{{ shortDate(item.updated_at) }}</span>
                        </NuxtLink>
                        <button
                            type="button"
                            class="shrink-0 text-muted-400 hover:text-rose-600"
                            :title="item.status === 'scheduled' ? 'Отменить отправку и удалить' : 'Удалить черновик'"
                            :disabled="item.status === 'sending'"
                            @click="removeDraft(item)"
                        >
                            <Icon name="ph:trash" class="size-4" />
                        </button>
                    </li>
                </ul>
            </div>
        </main>
        <main v-else>
            <!-- what to do with the chosen letters -->
            <div
                v-if="selectedEmails.length"
                class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border-l-[3px] border-l-primary-600 bg-muted-100 px-3 py-2 text-sm text-muted-800 dark:border-l-primary-400 dark:bg-muted-700 dark:text-muted-100"
            >
                <span class="font-medium">Выбрано: {{ selectedEmails.length }}</span>
                <button type="button" class="inline-flex items-center gap-1" @click="addContactModal.open">
                    <Icon name="ph:user-plus" class="size-4 text-primary-600 dark:text-primary-200" />
                    Добавить контакты
                </button>
                <button type="button" class="inline-flex items-center gap-1" @click="addDealModal.open">
                    <Icon name="ph:currency-circle-dollar" class="size-4 text-blue-600 dark:text-blue-400" />
                    Создать сделку
                </button>
                <button
                    v-if="unreadCount > 0"
                    type="button"
                    class="inline-flex items-center gap-1"
                    :disabled="isLoadingMap.read"
                    @click="markAsRead"
                >
                    <Icon :name="isLoadingMap.read ? 'lucide:loader-circle' : 'ph:envelope-simple-open'" class="size-4 text-primary-600 dark:text-primary-200" :class="isLoadingMap.read ? 'animate-spin' : ''" />
                    Прочитано
                </button>
                <button type="button" class="inline-flex items-center gap-1" @click="bulkFlag(!selectedEmails.every((e) => e.flagged))">
                    <Icon :name="selectedEmails.every((e) => e.flagged) ? 'ph:flag' : 'ph:flag-fill'" class="size-4 text-rose-500" />
                    {{ selectedEmails.every((e) => e.flagged) ? 'Снять флажок' : 'Флажок' }}
                </button>
                <label v-if="!['deleted', 'spam'].includes(filters.direction)" class="inline-flex items-center gap-1">
                    <Icon name="ph:user-circle-plus" class="size-4 text-primary-600 dark:text-primary-200" />
                    <select class="bg-transparent outline-none" @focus="loadStaff" @change="onBulkResponsible">
                        <option value="">Ответственный…</option>
                        <option value="0">Никто</option>
                        <option v-for="person of staff" :key="person.id" :value="person.id">{{ person.username }}</option>
                    </select>
                </label>
                <button
                    v-if="filters.direction === 'incoming' || filters.direction === 'outgoing'"
                    type="button"
                    class="inline-flex items-center gap-1"
                    :disabled="isLoadingMap.spamall"
                    @click="() => markAsSpam()"
                >
                    <Icon :name="isLoadingMap.spamall ? 'lucide:loader-circle' : 'lucide:octagon-alert'" class="size-4 text-yellow-700 dark:text-yellow-200" :class="isLoadingMap.spamall ? 'animate-spin' : ''" />
                    В спам
                </button>
                <button
                    v-if="['incoming', 'outgoing', 'folder'].includes(filters.direction) && selectedEmails.every(mayDelete)"
                    type="button"
                    class="inline-flex items-center gap-1"
                    :disabled="isLoadingMap.archiveall"
                    @click="() => setArchived(true)"
                >
                    <Icon :name="isLoadingMap.archiveall ? 'lucide:loader-circle' : 'ph:archive'" class="size-4 text-primary-600 dark:text-primary-200" :class="isLoadingMap.archiveall ? 'animate-spin' : ''" />
                    В архив
                </button>
                <button
                    v-if="filters.direction === 'archive'"
                    type="button"
                    class="inline-flex items-center gap-1"
                    :disabled="isLoadingMap.archiveall"
                    @click="() => setArchived(false)"
                >
                    <Icon name="ph:tray-arrow-up" class="size-4 text-primary-600 dark:text-primary-200" />
                    Из архива
                </button>
                <label v-if="!['deleted', 'spam'].includes(filters.direction) && folders.length" class="inline-flex items-center gap-1">
                    <Icon name="ph:folder-simple-plus" class="size-4 text-primary-600 dark:text-primary-200" />
                    <select class="bg-transparent outline-none" @change="onBulkFolder">
                        <option value="">В папку…</option>
                        <option v-for="folder of folders" :key="folder.id" :value="folder.id">{{ folder.name }}</option>
                    </select>
                </label>
                <button
                    v-if="filters.direction === 'folder'"
                    type="button"
                    class="inline-flex items-center gap-1"
                    @click="removeFromFolder"
                >
                    <Icon name="ph:folder-minus" class="size-4 text-primary-600 dark:text-primary-200" />
                    Убрать из папки
                </button>
                <button
                    v-if="filters.direction === 'spam'"
                    type="button"
                    class="inline-flex items-center gap-1"
                    :disabled="isLoadingMap.notspamall"
                    @click="() => markAsNotSpam()"
                >
                    <Icon name="ph:tray" class="size-4 text-primary-600 dark:text-primary-200" />
                    Не спам
                </button>
                <button
                    v-if="filters.direction === 'deleted'"
                    type="button"
                    class="inline-flex items-center gap-1"
                    :disabled="isLoadingMap.restoreall"
                    @click="() => restore()"
                >
                    <Icon name="ph:arrow-counter-clockwise" class="size-4 text-primary-600 dark:text-primary-200" />
                    Восстановить
                </button>
                <!-- letters of the shared mailbox: only an admin or a manager deletes them (an agent: the ones they sent) -->
                <button
                    v-if="filters.direction !== 'deleted' && selectedEmails.every(mayDelete)"
                    type="button"
                    class="inline-flex items-center gap-1"
                    :disabled="isLoadingMap.deleteall"
                    @click="() => deleteConfirmation.open({description: deleteQuestion()})"
                >
                    <Icon :name="isLoadingMap.deleteall ? 'lucide:loader-circle' : 'ph:trash'" class="size-4 text-rose-600 dark:text-rose-400" :class="isLoadingMap.deleteall ? 'animate-spin' : ''" />
                    Удалить
                </button>
                <button type="button" class="ms-auto text-muted-500 hover:text-muted-700 dark:text-muted-300" @click="selectedEmails = []">
                    Снять выбор
                </button>
            </div>
            <div class="text-sm border border-muted-200 dark:border-muted-700 rounded-md overflow-hidden">
                <!-- «Выделить все», «Отметить все прочитанными», «Группировать письма одной темы» -->
                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 bg-muted-50 px-3 py-2 text-xs text-muted-600 dark:bg-muted-800 dark:text-muted-300">
                    <BaseCheckbox
                        :checked="emails.data.length > 0 && selectedEmails.length === emails.data.length"
                        rounded="sm"
                        label="Выделить все"
                        :classes="{wrapper: 'shrink-0'}"
                        title="Выбрать все письма на странице"
                        @change="onSelectAll"
                    />
                    <button
                        v-if="canReadAll"
                        type="button"
                        class="inline-flex items-center gap-1 hover:text-primary-600 dark:hover:text-primary-300"
                        :disabled="isLoadingMap.readall"
                        title="Все непрочитанные письма этой папки (с фильтрами и поиском) станут прочитанными"
                        @click="readAll"
                    >
                        <Icon :name="isLoadingMap.readall ? 'lucide:loader-circle' : 'ph:checks'" class="size-4" :class="isLoadingMap.readall ? 'animate-spin' : ''" />
                        Отметить все прочитанными
                    </button>
                    <span v-if="search.trim() && !emailsLoading">Найдено: {{ emails.count }}</span>
                    <label
                        class="ms-auto flex cursor-pointer items-center gap-1.5"
                        title="Письма одной переписки — одной строкой со счётчиком; в открытом письме — вся переписка по порядку"
                    >
                        <input v-model="grouped" type="checkbox" class="size-3.5 rounded border-muted-300 text-primary-600">
                        Группировать письма одной темы
                    </label>
                </div>
                <BasePlaceload
                    v-show="emailsLoading"
                    class="h-2 w-full"
                />
                <div
                    v-if="!emailsLoading && !emails.data.length"
                    class="bg-white dark:bg-muted-800 py-4 px-3 text-center text-muted-500 dark:text-muted-400"
                >
                    {{ search.trim() ? 'Ничего не найдено' : clientTab === 'unsorted' && filters.direction === 'incoming' ? 'Неразобранных писем нет' : 'Писем нет' }}
                </div>
                <ul
                    v-if="!emailsLoading && emails.data"
                    class="bg-white dark:bg-muted-800 divide-y divide-muted-200 dark:divide-muted-700 border-t border-t-muted-200 dark:border-t-muted-700"
                >
                    <template v-for="(email, index) in emails.data" :key="email.id">
                    <!-- «Сегодня», «Вчера», «На этой неделе», the month: where the letters of another time begin -->
                    <li
                        v-if="index === 0 || dayGroup(email.sent_at) !== dayGroup(emails.data[index - 1]?.sent_at)"
                        class="bg-muted-50 px-3 pb-1 pt-2.5 text-xs font-medium text-muted-500 dark:bg-muted-900/50 dark:text-muted-400"
                    >{{ dayGroup(email.sent_at) }}</li>
                    <li
                        class="group flex items-start gap-3 px-3 py-2.5 hover:bg-muted-50 dark:hover:bg-muted-900 transition-colors duration-300"
                        :class="currentEmail?.id === email.id ? 'bg-primary-500/5' : ''"
                    >
                        <BaseCheckbox
                            v-model="selectedEmails"
                            :value="email"
                            rounded="sm"
                            :classes="{wrapper: 'shrink-0 mt-0.5'}"
                        />
                        <button
                            type="button"
                            class="mail-cols min-w-0 flex-1 text-left"
                            @click="() => onEmailToggle(email)"
                        >
                            <!-- who: the contact · the company, the address under it -->
                            <div class="flex min-w-0 items-start gap-2">
                                <span
                                    class="mt-2.5 shrink-0 inline-block bg-primary-600 dark:bg-primary-200 w-2 h-2 rounded-full"
                                    :class="email.read ? 'invisible' : ''"
                                    :title="email.read ? undefined : 'Не прочитано'"
                                />
                                <span
                                    class="flex size-7 shrink-0 select-none items-center justify-center rounded-full text-xs font-semibold text-white"
                                    :style="{backgroundColor: avatarColor(email)}"
                                    aria-hidden="true"
                                >{{ avatarInitial(email) }}</span>
                                <div class="flex min-w-0 flex-1 flex-col">
                                    <span class="truncate text-muted-900 dark:text-white" :class="!email.read ? 'font-semibold' : ''">{{ whoOf(email) }}</span>
                                    <span v-if="addressLine(email)" class="truncate text-xs text-muted-500 dark:text-muted-400">{{ addressLine(email) }}</span>
                                </div>
                                <span class="shrink-0 text-xs text-muted-500 dark:text-muted-400 lg:hidden">{{ shortDate(email.sent_at) }}</span>
                            </div>
                            <!-- the deal, the subject and the beginning of the text -->
                            <div class="flex min-w-0 items-center gap-2">
                                <span
                                    v-for="deal of (email.deals ?? []).slice(0, 1)"
                                    :key="deal.id"
                                    class="max-w-[10rem] lg:max-w-[14rem] shrink-0 truncate rounded-md px-1.5 text-xs leading-5"
                                    :class="deal.stage_color ? 'text-white' : 'bg-muted-100 text-muted-700 dark:bg-muted-700 dark:text-muted-200'"
                                    :style="deal.stage_color ? {backgroundColor: deal.stage_color} : undefined"
                                    :title="[`№${deal.display_id} ${deal.label}`, deal.stage, deal.closed ? 'закрыта' : '', (email.deals?.length ?? 0) > 1 ? `и ещё сделок: ${(email.deals?.length ?? 1) - 1}` : ''].filter(Boolean).join(' · ')"
                                >№{{ deal.display_id }} {{ deal.label }}</span>
                                <span
                                    v-if="email.responsible"
                                    class="max-w-[8rem] shrink-0 truncate rounded-full bg-primary-500/10 px-1.5 text-xs leading-5 text-primary-700 dark:text-primary-200"
                                    :title="`Ответственный: ${email.responsible.username}`"
                                ><Icon name="ph:user-circle" class="size-3.5 align-[-2px]" /> {{ email.responsible.username }}</span>
                                <span
                                    v-if="(email.thread_count ?? 0) > 1"
                                    class="shrink-0 rounded-full bg-muted-200 px-1.5 text-xs leading-5 text-muted-700 dark:bg-muted-600 dark:text-muted-100"
                                    :title="`Переписка: ${email.thread_count} ${lettersWord(email.thread_count ?? 0)}`"
                                >{{ email.thread_count }}</span>
                                <span class="line-clamp-1 min-w-0 flex-1 break-words">
                                    <span class="text-muted-900 dark:text-white" :class="!email.read ? 'font-semibold' : ''">{{ email.subject?.trim() || '(без темы)' }}</span>
                                    <span v-if="snippetOf(email)" class="text-muted-500 dark:text-muted-400"> — {{ snippetOf(email) }}</span>
                                </span>
                                <Icon v-if="email.files?.length" name="ph:paperclip" class="size-4 shrink-0 text-muted-400" />
                            </div>
                            <span class="hidden lg:block text-right text-xs text-muted-500 dark:text-muted-400">{{ shortDate(email.sent_at) }}</span>
                        </button>
                        <!-- «Отметить флажком»: on a computer it shows when the row is pointed at, or when it is set -->
                        <button
                            type="button"
                            class="mt-0.5 shrink-0 rounded p-0.5 transition-opacity hover:bg-muted-100 dark:hover:bg-muted-700"
                            :class="email.flagged ? 'text-rose-500' : 'text-muted-300 dark:text-muted-500 lg:opacity-0 lg:group-hover:opacity-100'"
                            :title="email.flagged ? 'Снять флажок' : 'Отметить флажком'"
                            @click.stop="toggleFlag(email)"
                        >
                            <Icon :name="email.flagged ? 'ph:flag-fill' : 'ph:flag'" class="size-4" />
                        </button>
                    </li>
                    </template>
                </ul>
            </div>
        </main>
        <BasePagination
            v-if="emails.count > perPage"
            v-model:current-page="currentPage"
            class="my-2"
            :item-per-page="perPage"
            :total-items="emails.count"
            :max-links-displayed="breakpoints.lg.value ? 7 : 1"
            shape="rounded"
        />
            </div>
        </div>
        <Transition
            :duration="300"
            name="drawer"
        >
            <div
                v-if="currentEmail"
                class="fixed right-0 top-0 bg-black/40 h-full w-full z-[9999]"
            >
                <div
                    v-click-outside="() => { if (!compose.state.value) onEmailToggle(undefined); }"
                    class="bg-white h-full w-full md:max-w-[80vw] inner ml-auto"
                >
                    <Single
                        :key="currentEmail.id"
                        :email="currentEmail"
                        closable
                        :has-prev="letterIndex > 0"
                        :has-next="letterIndex >= 0 && letterIndex < emails.data.length - 1"
                        @changed="onLetterChanged"
                        @linked="() => fetchEmails()"
                        @navigate="onNavigate"
                        @close="() => onEmailToggle(undefined)"
                        @read="() => { fetchUnsortedUnread(); fetchCounters(); }"
                        @marked="onMarked"
                    />
                </div>
            </div>
        </Transition>
        <!-- «Написать письмо», «Переслать», a draft again: the letter is written over the list (the draft is kept by itself) -->
        <Transition :duration="300" name="drawer">
            <div v-if="compose.state.value" class="fixed right-0 top-0 z-[10000] h-full w-full bg-black/40">
                <div class="inner ml-auto flex h-full w-full flex-col bg-white dark:bg-muted-800 md:max-w-3xl">
                    <div class="flex items-center gap-2 border-b border-muted-200 px-4 py-2.5 dark:border-muted-700">
                        <span class="font-medium text-muted-900 dark:text-white">{{ compose.state.value.forward ? 'Переслать письмо' : compose.state.value.draft ? 'Черновик' : 'Новое письмо' }}</span>
                        <span class="text-xs text-muted-400">черновик сохраняется сам</span>
                        <button
                            type="button"
                            class="ms-auto rounded-md p-1.5 text-muted-600 hover:bg-muted-100 dark:text-muted-200 dark:hover:bg-muted-700"
                            title="Закрыть (Esc): написанное останется в «Черновиках»"
                            @click="compose.close()"
                        ><Icon name="ph:x" class="size-5" /></button>
                    </div>
                    <div class="min-h-0 flex-1 overflow-y-auto p-4">
                        <NewLetter :key="compose.key.value" embedded :params="compose.state.value" @done="onComposeDone" />
                    </div>
                </div>
            </div>
        </Transition>
        <AddContactModal
            id="AddContactModal"
            :emails="selectedEmails"
            @saved="() => fetchEmails()"
        />
        <AddDealModal
            id="AddDealModal"
            :emails="selectedEmails"
            @saved="onDealsCreated"
        />
        <Confirmation 
            id="DeleteConfirmation" 
            title="Удалить письмо" 
            description="Вы действительно хотите удалить выбранные письма?" 
            :on-confirm="onDelete"
        />
    </div>
</template>

<script lang="ts" setup>
import DatePicker from "@vuepic/vue-datepicker";
import moment from "moment";

import Confirmation from "~/components/common/Confirmation.vue";
import AddContactModal from "~/components/mail/AddContactModal.vue";
import AddDealModal from "~/components/mail/AddDealModal.vue";
import TairoPopover from "~/components/tairo/TairoPopover.vue";
import { useAsync } from "~/composables/useAsync";
import type { Email, MailCounters, MailDraft, MailFolder, MailSyncStatus } from "~/types/mail";
import { type User, UserRole } from "~/types/user";
import type { Stage } from "~/types/stage";
import { addressesOf, letterSnippet } from "~/utils/mailView";

import Single from "./index/[id].vue";
import NewLetter from "./new.vue";
import { useMailCompose } from "~/composables/useMailCompose";
import { queryToString } from "~/composables/useService";

definePageMeta({
    authRoute: true,
    layout: "account",
    verbose: "Почта",
    subject: "Mail"
});

useHead({
    title: "Почта"
});

enum Preset {
    All = "all",
    Unread = "unread",
    Read = "read",
    Autoprocessing = "autoporcessing",
    WithDeal = "with-deal",
    WithoutDeal = "without-deal",
} 

type Filters = {
    from: string;
    subject: string;
    dealLabel: string;
    stages: Stage[];
    withDeal: "" | "yes" | "no";
    withAttachments: "" | "yes" | "no";
    read: "" | "yes" | "no";
    dates: string[];
    direction: "incoming" | "outgoing" | "spam" | "deleted" | "archive" | "drafts" | "folder" | "flagged" | "mine";
    sort: {
        [key in keyof Email]?: number
    },
    skip: number;
    limit: number;
}

const initialFilters: Filters = {
    from: "",
    subject: "",
    dealLabel: "",
    stages: [],
    withDeal: "",
    withAttachments: "",
    read: "",
    dates: [],
    sort: {},
    skip: 0,
    limit: 25,
    direction: "incoming",
};

const toast = useToast("GlobalToast");
const route = useRoute();
const app = useAppConfig();
const stagesService = useService("stages", {auth: true});
const mailsService = useService("emails", {auth: true});
const addContactModal = useModal("AddContactModal");
const addDealModal = useModal("AddDealModal");
const deleteConfirmation = useModal("DeleteConfirmation");

const isDarkMode = useDarkMode();
const router = useRouter();
const breakpoints = useTailwindBreakpoints();
const filters = reactive<Filters>({...initialFilters});
const preset = ref<Preset>(Preset.All);
const currentEmail = ref<Email>();
const perPage = ref(app.pagination.defaultPageSize);
const currentPage = ref(route.query.page ? parseInt(route.query.page as string) : 1);
const unread = ref(false);
const selectedEmails = ref<Email[]>([]);
const { data: emails, isLoading: emailsLoading, run: runEmails } = useAsync<{data: Email[], count: number, page_size: number, current_page: number, last_page: number}>({data: [], count: 0, page_size: 0, current_page: 0, last_page: 0});
const { run: runStages, data: stages } = useAsync<Stage[]>([]);
const { runWithId, isLoadingMap } = useAsync();
const currentUser = useState<User>("user");
// the filter «Почты агентов» works for admin and manager (they see every letter)
const seesAllMail = computed(() => currentUser.value?.role === UserRole.Admin || currentUser.value?.role === UserRole.Manager);
const syncStatus = ref<MailSyncStatus | null>(null);
// «Черновики» and «Мои папки»
const draftService = useService("emails/drafts", {auth: true});
const folderService = useService("emails/folders", {auth: true});
const drafts = ref<MailDraft[]>([]);
const draftsLoading = ref(false);
const folders = ref<MailFolder[]>([]);
const folderId = ref<number | null>(null);
const currentFolder = computed(() => folders.value.find((folder) => folder.id === folderId.value) ?? null);
const creatingFolder = ref(false);
const renamingFolder = ref(false);
const folderName = ref("");

const compose = useMailCompose();

// the numbers beside the folders (GET /emails/counters)
const counters = ref<MailCounters>({ inbox: 0, spam: 0, flagged: 0, responsible: 0 });

async function fetchCounters() {
    const result = await promiseResult(mailsService.get<MailCounters>("counters").exec());
    if (result.ok && result.value) counters.value = result.value;
}

type Direction = Filters["direction"];
const systemFolders = computed<{ value: Direction; label: string; icon: string; count?: number; strong?: boolean }[]>(() => [
    { value: "incoming", label: "Входящие", icon: "ph:tray", count: counters.value.inbox, strong: true },
    { value: "flagged", label: "Отмеченные", icon: "ph:flag", count: counters.value.flagged },
    { value: "mine", label: "Назначенные мне", icon: "ph:user-circle", count: counters.value.responsible },
    { value: "outgoing", label: "Отправленные", icon: "ph:paper-plane-right" },
    { value: "drafts", label: "Черновики", icon: "ph:note-pencil", count: drafts.value.length },
    { value: "archive", label: "Архив", icon: "ph:archive" },
    { value: "spam", label: "Спам", icon: "lucide:octagon-alert", count: counters.value.spam },
    { value: "deleted", label: "Удалённые", icon: "ph:trash" },
]);

function openDirection(value: Direction) {
    currentPage.value = 1;
    if (filters.direction === value) {
        selectedEmails.value = [];
        fetchEmails();
    } else {
        filters.direction = value;
    }
}

// «Поиск»: every word in the sender, the subject, the text, the recipients or a file's name
const search = ref(String(route.query.q ?? ""));
const searchRef = ref<HTMLInputElement>();

function onSearchNow() {
    selectedEmails.value = [];
    if (currentPage.value !== 1) currentPage.value = 1; // its watcher loads the list
    else fetchEmails();
}

const onSearchInput = debounce(() => onSearchNow(), 450);

function clearSearch() {
    if (!search.value) return;
    search.value = "";
    onSearchNow();
}

const HOTKEYS: [string, string][] = [
    ["N", "написать письмо"],
    ["/", "поиск"],
    ["R", "ответить"],
    ["Shift + R", "ответить всем"],
    ["F", "переслать"],
    ["I", "флажок"],
    ["E", "в архив"],
    ["Delete", "удалить"],
    ["Ctrl + ← / →", "предыдущее / следующее"],
    ["Esc", "закрыть"],
];
const showKeys = ref(false);

// «Отметить все прочитанными»: not where every letter is ours or deleted
const canReadAll = computed(() => !["outgoing", "drafts", "deleted"].includes(filters.direction));

async function readAll() {
    const query = listQuery();
    for (const key of ["sort", "skip", "limit", "threads"]) delete query[key];
    const result = await promiseResult(runWithId(mailsService.patch<{ read: number }>(`read-all?${queryToString(query)}`, {}).exec() as any, "readall"));
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    emails.value.data = emails.value.data.map((email) => ({...email, read: true}));
    const read = (result.value as { read?: number })?.read ?? 0;
    toast.show({message: read ? `Прочитано писем: ${read}` : "Непрочитанных писем нет", type: "success", timeout: 3000});
    fetchCounters();
    fetchUnsortedUnread();
}

/** «Отметить флажком» for one row (a conversation: its letters of the list). */
async function toggleFlag(email: Email) {
    const flagged = !email.flagged;
    const ids = idsOf([email]);
    const result = await promiseResult(mailsService.patch("flag", { ids, flagged }).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    if (filters.direction === "flagged" && !flagged) emails.value.data = emails.value.data.filter((e) => e.id !== email.id);
    else emails.value.data = emails.value.data.map((e) => e.id === email.id ? ({...e, flagged}) : e);
    fetchCounters();
}

async function bulkFlag(flagged: boolean) {
    const ids = idsOf(selectedEmails.value);
    const result = await promiseResult(mailsService.patch("flag", { ids, flagged }).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    const chosen = new Set(selectedEmails.value.map((e) => e.id));
    if (filters.direction === "flagged" && !flagged) emails.value.data = emails.value.data.filter((e) => !chosen.has(e.id));
    else emails.value.data = emails.value.data.map((e) => chosen.has(e.id) ? ({...e, flagged}) : e);
    selectedEmails.value = [];
    fetchCounters();
}

// «Ответственный»: the staff a letter can be given to
const staff = ref<{ id: number; username: string }[]>([]);

async function loadStaff() {
    if (staff.value.length) return;
    const result = await promiseResult(mailsService.get<{ id: number; username: string }[]>("staff").exec());
    if (result.ok) staff.value = result.value ?? [];
}

async function onBulkResponsible(e: Event) {
    const select = e.target as HTMLSelectElement;
    const value = select.value;
    select.value = "";
    if (value === "") return;
    const ids = idsOf(selectedEmails.value);
    const result = await promiseResult(mailsService.patch<{ responsible: { id: number; username: string } | null }>("responsible", { ids, user_id: Number(value) || null }).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    const responsible = (result.value as any)?.responsible ?? null;
    const chosen = new Set(selectedEmails.value.map((e) => e.id));
    emails.value.data = emails.value.data.map((e) => chosen.has(e.id) ? ({...e, responsible}) : e);
    selectedEmails.value = [];
    toast.show({message: responsible ? `Ответственный: ${responsible.username}` : "Ответственного нет", type: "success", timeout: 3000});
    fetchCounters();
}

/** The flag / the responsible of letters changed in the letter opened. */
function onMarked(ids: number[], marks: Partial<Email>) {
    emails.value.data = emails.value.data.map((e) => (ids.includes(e.id) || e.thread_ids?.some((id) => ids.includes(id)) ? ({...e, ...marks}) : e));
    fetchCounters();
}

/** The new letter was sent (or its draft deleted): the window closes. */
function onComposeDone() {
    compose.close();
}

// the window closed: what was written is in «Черновики» now (saved as the form closed)
watch(() => compose.state.value, (open, was) => {
    if (open || !was) return;
    setTimeout(() => {
        fetchDrafts();
        if (filters.direction === "drafts") fetchEmails();
    }, 800);
});

// «Группировать письма одной темы»: one row per conversation (the server groups: GET /emails?threads=true)
const THREADS_KEY = "crm-mail-threads";
const grouped = ref(typeof localStorage === "undefined" || localStorage.getItem(THREADS_KEY) !== "0");
watch(grouped, (on) => {
    try { localStorage.setItem(THREADS_KEY, on ? "1" : "0"); } catch { /* the choice lives for this page only */ }
    selectedEmails.value = [];
    if (currentPage.value !== 1) currentPage.value = 1; // its watcher loads the list
    else fetchEmails();
});

/** The letters an action on the chosen rows is for: a conversation row stands for its letters of this list. */
function idsOf(list: Email[]): number[] {
    return [...new Set(list.flatMap((email) => email.thread_ids?.length ? email.thread_ids : [email.id]))];
}

function lettersWord(n: number) {
    const last = n % 10;
    const tens = n % 100;
    if (last === 1 && tens !== 11) return "письмо";
    if (last >= 2 && last <= 4 && (tens < 12 || tens > 14)) return "письма";
    return "писем";
}

// the letter opened over the list: its place in the list, for the arrows (Ctrl + ← / →) and Esc
const letterIndex = computed(() => {
    const id = currentEmail.value?.id;
    if (!id) return -1;
    return emails.value.data.findIndex((email) => email.id === id || !!email.thread_ids?.includes(id));
});

function onNavigate(step: number) {
    const next = emails.value.data[letterIndex.value + step];
    if (letterIndex.value >= 0 && next) onEmailToggle(next);
}

function onLetterKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    // not while a field or the editor is typed in, nor under an open window
    if (target?.closest?.("input, textarea, select, [contenteditable='true'], .ck-content") || document.querySelector("[role='dialog']")) return;
    if (compose.state.value) {
        if (e.key === "Escape") compose.close();
        return;
    }
    if (!currentEmail.value) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.code === "KeyN") {
            e.preventDefault();
            compose.open();
        } else if (e.key === "/" || e.code === "Slash") {
            e.preventDefault();
            searchRef.value?.focus();
        }
        return;
    }
    if (e.key === "Escape") return onEmailToggle(undefined);
    if (e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        onNavigate(e.key === "ArrowLeft" ? -1 : 1);
    }
}

async function fetchDrafts() {
    draftsLoading.value = true;
    const result = await promiseResult(draftService.find<MailDraft[]>().exec());
    draftsLoading.value = false;
    if (result.ok) drafts.value = result.value ?? [];
}

async function fetchFolders() {
    const result = await promiseResult(folderService.find<MailFolder[]>().exec());
    if (result.ok) folders.value = result.value ?? [];
}

function draftStatus(item: MailDraft): string {
    if (item.status === "scheduled") return `Уйдёт ${item.send_at ? new Date(item.send_at).toLocaleString("ru", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"}) : ""}`;
    if (item.status === "sending") return "Отправляется…";
    if (item.status === "failed") return `Не отправлено: ${item.error ?? ""}`;
    return "Черновик";
}

function draftSnippet(item: MailDraft): string {
    return String(item.body ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
}

async function removeDraft(item: MailDraft) {
    const result = await promiseResult(draftService.remove(item.id).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    drafts.value = drafts.value.filter((d) => d.id !== item.id);
    toast.show({message: item.status === "scheduled" ? "Отправка отменена, письмо удалено" : "Черновик удалён", type: "success", timeout: 3000});
}

function openFolder(id: number) {
    folderId.value = id;
    if (filters.direction === "folder") {
        selectedEmails.value = [];
        fetchEmails();
    } else {
        filters.direction = "folder";
    }
}

function startFolder(folder?: MailFolder) {
    renamingFolder.value = !!folder;
    folderName.value = folder?.name ?? "";
    creatingFolder.value = true;
}

async function createFolder() {
    const name = folderName.value.trim();
    if (!name) return;
    const result = renamingFolder.value && currentFolder.value
        ? await promiseResult(folderService.patch<MailFolder>(currentFolder.value.id, {name}).exec())
        : await promiseResult(folderService.create<MailFolder>({name}).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    creatingFolder.value = false;
    folderName.value = "";
    const wasRename = renamingFolder.value;
    renamingFolder.value = false;
    await fetchFolders();
    if (!wasRename) toast.show({message: `Папка «${name}» создана: выберите письма и нажмите «В папку…»`, type: "success", timeout: 4000});
}

async function removeFolder(folder: MailFolder) {
    if (!window.confirm(`Удалить папку «${folder.name}»? Письма останутся во «Входящих» и других папках.`)) return;
    const result = await promiseResult(folderService.remove(folder.id).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    await fetchFolders();
    folderId.value = null;
    filters.direction = "incoming";
}

/** «В архив» / «Из архива» for the chosen letters. */
async function setArchived(archived: boolean) {
    const ids = idsOf(selectedEmails.value);
    const results = await promiseResult(runWithId(
        Promise.all(ids.map((id) => mailsService.patch(`${id}/${archived ? "archive" : "unarchive"}`, {}).exec())),
        "archiveall",
    ));
    if (!results.ok) {
        fetchEmails();
        return toast.show({message: results.error.message, type: "error", timeout: 4000});
    }
    // a folder of the user's own shows its archived letters too
    if (filters.direction !== "folder") emails.value.data = emails.value.data.filter((email) => !ids.includes(email.id));
    selectedEmails.value = [];
    toast.show({message: archived ? `В архиве: ${ids.length}` : `Вернулись из архива: ${ids.length}`, type: "success", timeout: 3000});
}

async function onBulkFolder(e: Event) {
    const select = e.target as HTMLSelectElement;
    const id = Number(select.value);
    select.value = "";
    if (!id) return;
    const ids = idsOf(selectedEmails.value);
    const result = await promiseResult(folderService.post(`${id}/letters`, {ids}).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    const name = folders.value.find((folder) => folder.id === id)?.name ?? "";
    toast.show({message: `В папке «${name}»: ${ids.length}`, type: "success", timeout: 3000});
    selectedEmails.value = [];
    fetchFolders();
    if (filters.direction === "folder" && folderId.value === id) fetchEmails();
}

async function removeFromFolder() {
    if (!folderId.value) return;
    const ids = idsOf(selectedEmails.value);
    const result = await promiseResult(folderService.post(`${folderId.value}/letters/remove`, {ids}).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    emails.value.data = emails.value.data.filter((email) => !ids.includes(email.id));
    selectedEmails.value = [];
    fetchFolders();
}
const syncStatusService = useService("emails/sync-status", {auth: true});

/**
 * «От клиентов»: letters in a deal or from a contact / a company address; «Неразобранные»: the rest
 * (newsletters, a new client's first letter). The inbox used to be mostly newsletters.
 */
type ClientTab = "clients" | "unsorted" | "all";
const clientTabs: { value: ClientTab; label: string }[] = [
    { value: "clients", label: "От клиентов" },
    { value: "unsorted", label: "Неразобранные" },
    { value: "all", label: "Все" },
];
const clientTab = ref<ClientTab>((["clients", "unsorted", "all"] as string[]).includes(String(route.query.tab)) ? route.query.tab as ClientTab : "clients");
const unsortedUnread = ref(0);

function setClientTab(tab: ClientTab) {
    if (clientTab.value === tab) return;
    clientTab.value = tab;
    currentPage.value = 1;
    selectedEmails.value = [];
    fetchEmails();
}

/** How many unsorted letters nobody of us has read: the tab shows it, so a new client is not missed. */
function fetchUnsortedUnread() {
    mailsService.find({ limit: 1, skip: 0, outgoing: false, is_spam: false, of_client: false, read: false }).exec()
        .then((page: any) => { unsortedUnread.value = Number(page?.count ?? 0); })
        .catch(() => undefined);
}

/** The contact · the company of the letter, else the name or the address (to whom, for a letter we sent). */
function whoOf(email: Email): string {
    const client = [email.client?.contact?.username, email.client?.company?.name].filter(Boolean).join(" · ");
    if (client) return client;
    if (email.outgoing) return (email.to ?? []).map((r) => r.value).join(", ") || "(без адресата)";
    return email.from_name || email.from || "(без отправителя)";
}

/** The address under the name, when the name is not the address itself. */
function addressLine(email: Email): string {
    const address = email.outgoing ? (email.to ?? []).map((r) => r.value).join(", ") : (email.from ?? "");
    return address && address !== whoOf(email) ? address : "";
}

const snippets = new WeakMap<object, string>();
function snippetOf(email: Email): string {
    if (!snippets.has(email)) snippets.set(email, letterSnippet(email));
    return snippets.get(email) ?? "";
}

const timeFormat = new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short" });
const fullDateFormat = new Intl.DateTimeFormat("ru", { day: "2-digit", month: "2-digit", year: "numeric" });

/** «14:05» today, «21 нояб.» this year, «21.11.2025» before. */
const monthFormat = new Intl.DateTimeFormat("ru", { month: "long", year: "numeric" });

/** The separator a letter stands under: «Сегодня», «Вчера», «На этой неделе», then its month. */
function dayGroup(value?: string | null): string {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return "Без даты";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const day = new Date(date);
    day.setHours(0, 0, 0, 0);
    const days = Math.round((today.getTime() - day.getTime()) / 86400000);
    if (days <= 0) return "Сегодня";
    if (days === 1) return "Вчера";
    if (days < 7) return "На этой неделе";
    const month = monthFormat.format(date).replace(/\s*г\.?$/, "");
    return month.charAt(0).toUpperCase() + month.slice(1);
}

const AVATAR_COLORS = ["#3b82f6", "#f97316", "#10b981", "#8b5cf6", "#ef4444", "#0ea5e9", "#eab308", "#ec4899"];

function avatarInitial(email: Email): string {
    return (whoOf(email).replace(/^[^\p{L}\p{N}]+/u, "")[0] ?? "?").toUpperCase();
}

/** One colour per correspondent, the same in the list and in the letter. */
function avatarColor(email: Email): string {
    let sum = 0;
    for (const char of String((email.outgoing ? whoOf(email) : email.from) || whoOf(email)).toLowerCase()) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
    return AVATAR_COLORS[sum % AVATAR_COLORS.length];
}

function shortDate(value?: string | null): string {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return timeFormat.format(date);
    if (date.getFullYear() === now.getFullYear()) return dayFormat.format(date);
    return fullDateFormat.format(date);
}

/**
 * The shared mailbox is everybody's: an admin or a manager deletes its letters, an agent the ones they
 * sent and the ones written to them alone (the server checks the same and answers 403 otherwise).
 */
function mayDelete(email: Email): boolean {
    if (seesAllMail.value) return true;
    if (email.outgoing) return email.sent_by?.id === currentUser.value?.id;
    const own = String(currentUser.value?.email ?? "").toLowerCase();
    const recipients = addressesOf([...(email.to ?? []), ...(email.cc ?? [])].map((r) => r.value));
    return !!own && recipients.length === 1 && recipients[0] === own;
}

function deleteQuestion(): string {
    const list = selectedEmails.value;
    return list.length === 1
        ? `Удалить письмо «${list[0].subject?.trim() || "без темы"}»? Оно попадёт в «Удалённые», его можно будет восстановить.`
        : `Удалить выбранные письма (${list.length})? Они попадут в «Удалённые», их можно будет восстановить.`;
}

const unreadCount = computed(() => {
    let count = 0;
    for (const email of emails.value.data) {
        if (!email.read) count++;
    }
    return count;
});

async function onEmailToggle(email?: Email) {
    if (email) {
        document.documentElement.style.overflow = "hidden";
        // the drawer loads the whole letter, which marks it read (for this user)
        emails.value.data = emails.value.data.map((e) => e.id === email.id ? ({...e, read: true}) : e);
        // the address of the letter, so that it can be copied and opened again (/mails/:id)
        if (String(route.params.id ?? "") !== String(email.id)) router.replace({ path: `/mails/${email.id}`, query: route.query });
    } else {
        document.documentElement.style.overflow = "auto";
        if (route.params.id) router.replace({ path: "/mails", query: route.query });
    }
    currentEmail.value = email;
}

/** The letter in the drawer moved (spam, not spam, restored): it leaves this folder. */
function onLetterChanged(id: number) {
    emails.value.data = emails.value.data.filter((email) => email.id !== id);
}

/** Deals made from the chosen letters: the list shows them at the letters. */
function onDealsCreated() {
    selectedEmails.value = [];
    fetchEmails();
}

/** /mails/:id opens the letter over the list (pages/mails/index.vue has no <NuxtPage>). */
async function openFromRoute() {
    const id = Number(route.params.id);
    if (!id) {
        // back in the browser from /mails/:id: the drawer closes
        if (currentEmail.value) {
            document.documentElement.style.overflow = "auto";
            currentEmail.value = undefined;
        }
        return;
    }
    if (currentEmail.value?.id === id) return;
    const result = await promiseResult(mailsService.get(id).exec());
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    onEmailToggle(result.value as Email);
}

async function restore(emailId?: number) {
    const ids = emailId ? [emailId] : idsOf(selectedEmails.value);
    const results = await promiseResult(runWithId(Promise.all(ids.map((id) => mailsService.patch(`${id}/restore`, {}).exec())) as any, emailId ? "restore" + emailId : "restoreall"));
    if (!results.ok) return toast.show({message: results.error.message, type: "error", timeout: 4000});
    emails.value.data = emails.value.data.filter((email) => !ids.includes(email.id));
    selectedEmails.value = selectedEmails.value.filter((email) => !ids.includes(email.id));
    toast.show({message: ids.length === 1 ? "Письмо восстановлено" : `Восстановлено писем: ${ids.length}`, type: "success", timeout: 3000});
}

async function markAsNotSpam(emailId?: number) {
    const ids = emailId ? [emailId] : idsOf(selectedEmails.value);
    const results = await promiseResult(runWithId(Promise.all(ids.map((id) => mailsService.patch(`${id}/not-spam`, {}).exec())) as any, emailId ? "notspam" + emailId : "notspamall"));
    if (!results.ok) return toast.show({message: results.error.message, type: "error", timeout: 4000});
    emails.value.data = emails.value.data.filter((email) => !ids.includes(email.id));
    selectedEmails.value = selectedEmails.value.filter((email) => !ids.includes(email.id));
}

function showSyncProblems(status?: MailSyncStatus | null) {
    if (!status) return;
    syncStatus.value = status;
    if (status.ok) return;
    const problems = [
        ...status.errors.map((error) => `${error.mailbox}: ${error.message}`),
        status.failing.length ? `не загружаются писем: ${status.failing.length}` : "",
    ].filter(Boolean);
    toast.show({message: `Почта загружена не полностью — ${problems.join("; ")}`, type: "error", timeout: 7000});
}

const formatter = new Intl.DateTimeFormat("ru", {
    month: "short",
    hour: "numeric",
    minute: "numeric",
    day: "numeric"
});

const presetDates = ref([
    { label: "За сегодня", value: [moment().subtract(1, "day").format("YYYY-MM-DD"), moment().add(1, "day").format("YYYY-MM-DD")] },
    { label: "За вчера", value: [moment().subtract(2, "day").format("YYYY-MM-DD"), moment().format("YYYY-MM-DD")] },
    { label: "За последние 30 дней", value: [moment().subtract(31, "day").format("YYYY-MM-DD"), moment().add(1, "day").format("YYYY-MM-DD")] },
    { label: "За эту неделю", value: [moment().startOf("week"), moment().endOf("week")] },
    { label: "За прошлую неделю", value: [moment().subtract(1, "week").startOf("week"), moment().subtract(1, "week").endOf("week")] },
    { label: "За этот месяц", value: [moment().startOf("month"), moment().endOf("month")] },
]);

function onSelectAll(e: Event) {
    const target = e.target as HTMLInputElement;
    if (target.checked) selectedEmails.value = emails.value.data;
    else selectedEmails.value = [];
}

function onPresetSelect(close: Function, e: Event) {
    const target = e.target as HTMLInputElement;
    const preset = target.value as Preset;
    const newFilters = {...initialFilters};
    switch (preset) {
        case Preset.All: {
        } break;
        case Preset.Read: {
            newFilters.read = "no";
        } break;
        case Preset.Unread: {
            newFilters.read = "yes";
        } break;
        case Preset.Autoprocessing: {
        } break;
        case Preset.WithDeal: {
            newFilters.withDeal = "yes";
        } break;
        case Preset.WithoutDeal: {
            newFilters.withDeal = "no";
        } break;
    }

    Object.assign(filters, newFilters);
    close();
    fetchEmails();
}


async function onDelete() {
    const promises = idsOf(selectedEmails.value).map((id) => mailsService.remove(id).exec());
    const result = await promiseResult(runWithId(Promise.all(promises) as any, "deleteall"));
    if (!result.ok) toast.show({message: result.error.message, type: "error", timeout: 4000});
    // deleted letters go to the Trash mailbox of the server: «Удалённые» shows them and brings them back
    else toast.show({message: "Письма перенесены в «Удалённые»", type: "success", timeout: 3000});
    fetchEmails();
    selectedEmails.value = [];
}

/** «Прочитано» for this user only (a colleague in Cc keeps the letter unread for themselves). */
async function markAsRead() {
    const ids = idsOf(selectedEmails.value.filter((email) => !email.read));
    if (!ids.length) return;
    const result = await promiseResult(runWithId(mailsService.patch("read", { ids }).exec() as any, "read"));
    if (!result.ok) return toast.show({message: result.error.message, type: "error", timeout: 4000});
    emails.value.data = emails.value.data.map((email) => ids.includes(email.id) ? ({...email, read: true}) : email);
    selectedEmails.value = [];
    fetchUnsortedUnread();
}

async function markAsSpam(emailId?: number) {
    let promises = [];
    if (emailId) promises.push(runWithId(mailsService.patch(`${emailId}/mark-as-spam`, {}).exec(), "spam" + emailId));
    else promises = idsOf(selectedEmails.value).map((id) => mailsService.patch(`${id}/mark-as-spam`, {}).exec());
    let results = await promiseResult(runWithId(Promise.all(promises), "spamall"));
    if (!results.ok) return toast.show({message: results.error.message, type: "error", timeout: 3000});

    if (emailId) {
        emails.value.data = emails.value.data.filter((email) => email.id !== emailId);
        selectedEmails.value = selectedEmails.value.filter((email) => email.id !== emailId);
    } else {
        emails.value.data = emails.value.data.filter((email) => !selectedEmails.value.some((se) => se.id === email.id));
        selectedEmails.value = [];
    }
}

// live: mail fetched from the server or sent by others appears by itself
useLive((changes) => { if (liveTouches(changes, "emails")) fetchEmails(); }, 1000);

/** The parameters of GET /emails for the folder, the filters and «Поиск» on screen. */
function listQuery(): Record<string, any> {
    const outgoing = filters.direction === "outgoing";
    const isSpam = filters.direction === "spam";
    const query: Record<string, any> = {
        sort: { sent_at: -1 },
        skip: (currentPage.value - 1) * perPage.value,
        limit: perPage.value,
        is_spam: isSpam,
    };
    // «Удалённые», «Архив», a folder of the user's own: both directions; the other folders by direction
    if (filters.direction === "deleted") query.deleted = true;
    else if (filters.direction === "archive") query.archived = true;
    else if (filters.direction === "folder") query.folder_id = folderId.value;
    else if (filters.direction === "flagged") query.flagged = true;
    else if (filters.direction === "mine") query.responsible = "me";
    else query.outgoing = outgoing;
    if (grouped.value) query.threads = true;
    if (search.value.trim()) query.search = search.value.trim().slice(0, 200);
    if (filters.from.trim().length >= 2) query.from = filters.from.trim();
    if (filters.subject.trim()) query.subject = filters.subject.trim();

    // «От клиентов» / «Неразобранные» of the inbox
    if (filters.direction === "incoming" && clientTab.value !== "all" && !search.value.trim()) {
        query.of_client = clientTab.value === "clients";
    }

    if (filters.stages.length) {
        query.stages = filters.stages.map((s) => s.id);
    }

    if (filters.dates?.length === 2) {
        query.till_date = filters.dates[1];
        query.from_date = filters.dates[0];
    }

    if (filters.dealLabel) {
        query.deal_label = filters.dealLabel;
    }

    if (filters.withDeal) {
        query.with_deal = filters.withDeal === "yes";
    }

    if (filters.withAttachments) {
        query.with_attachments = filters.withAttachments === "yes";
    }

    if (filters.read) {
        query.read = filters.read === "no";
    }

    if (filters.email_to?.value) {
        query.email_to = filters.email_to.value;
    }

    return query;
}

function fetchEmails(sync?: boolean) {
    if (filters.direction === "drafts") return fetchDrafts();
    const query = listQuery();
    fetchCounters();
    if (filters.direction === "incoming") fetchUnsortedUnread();
    if (!sync) return runEmails(mailsService.find(query).exec());

    // The sync endpoint answers with the refreshed list. If the mail server
    // cannot be reached, say so and still show what is stored locally.
    runEmails(
        mailsService.get("sync", query).exec().then((page: any) => {
            showSyncProblems(page?.sync);
            return page;
        }).catch((e: any) => {
            toast.show({
                message: `Не удалось получить новую почту: ${e?.message ?? "ошибка сервера"}`,
                type: "error",
                timeout: 5000,
            });
            return mailsService.find(query).exec();
        }) as Promise<any>,
    );
}

watch(() => [currentPage.value, perPage.value, filters.direction], () => {
    selectedEmails.value = [];
    fetchEmails();
});


type AgentEmail = { id: number; value: string; };
type AgentEmailResponse = AgentEmail[];

const { run: runAgentEmails, data: agentEmails, loading: agentEmailsLoading } = useAsync<{data: AgentEmailResponse[], count: number}>({ data: [], count: 0 });
const agentEmailService = useService("emails/agents-email", {auth: true});

async function fetchAgentEmails(search?: string) {
    try {
        const queryParams = { search, "sort[id]": -1 };
        runAgentEmails(agentEmailService.find<AgentEmailResponse>(queryParams).exec());
    } catch (error) {
        console.error("Failed to fetch agent emails:", error);
    }
}

const onEmailInput = debounce((e: Event) => {
    const target = e.target as HTMLInputElement;
    fetchAgentEmails(target.value);
}, 500);

const onEmailChange = (value: AgentEmail) => {
    filters.email_to = value;
    fetchEmails();
};

watch(() => route.params.id, () => openFromRoute());

onMounted(() => {
    runStages(stagesService.find().exec());
    // /mails?folder=drafts | archive: opened on that folder (from the letter form, a link)
    if (["drafts", "archive", "flagged", "mine", "outgoing", "spam", "deleted"].includes(String(route.query.folder))) filters.direction = route.query.folder as Direction;
    fetchEmails();
    fetchFolders();
    if (filters.direction !== "drafts") fetchDrafts();
    if (seesAllMail.value) fetchAgentEmails();
    openFromRoute();
    syncStatusService.find().exec().then((status: any) => { syncStatus.value = status; }).catch(() => undefined);
    window.addEventListener("keydown", onLetterKey);
});

onUnmounted(() => {
    window.removeEventListener("keydown", onLetterKey);
    document.documentElement.style.overflow = "auto";
});

</script>

<style scoped>
.drawer-enter-active .inner,
.drawer-leave-active .inner {
    transition: all 0.3s ease-in-out;
}
.drawer-enter-from .inner,
.drawer-leave-to .inner {
    transform: translateX(100%);
    opacity: 0;
}

/* a letter: on a phone two lines (who and the date, then the subject); on a computer three columns,
   the date always on screen (it used to be pushed past the right edge by fixed widths) */
.mail-cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: 0.125rem;
}
@media (min-width: 1025px) {
    .mail-cols {
        grid-template-columns: minmax(12rem, 18rem) minmax(0, 1fr) 6.5rem;
        column-gap: 1rem;
        align-items: center;
    }
}

</style>
