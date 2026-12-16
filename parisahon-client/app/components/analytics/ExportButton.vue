<template>
    <!-- the report as it is on the screen (its columns, its rows, its period) in an Excel file -->
    <BaseButton
        :disabled="!rows.length"
        :title="rows.length ? 'Выгрузить отчёт в Excel' : 'Нет строк для выгрузки'"
        data-report-export
        @click="exportReport"
    >
        <Icon name="ph:microsoft-excel-logo" class="size-4" />
        <span class="ms-1.5">Excel</span>
    </BaseButton>
</template>

<script setup lang="ts">
import type { Column } from '~/components/common/types';
import { formatDateTime } from '~/utils/format';
import { downloadXlsx, type XlsxCell } from '~/utils/xlsx';

const props = defineProps<{
    // the report, the start of the file name: «Аналитика по менеджерам 2026-12-01 – 2026-12-15.xlsx»
    name: string;
    columns: Column[];
    rows: any[];
    // [from, till] (YYYY-MM-DD); null — all time
    period?: [string, string] | null;
}>();

// the text of a cell: a column may give HTML (a link, a badge) — only its text goes to the file
function plain(value: unknown): XlsxCell {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    const text = String(value);
    if (!/[<>]/.test(text)) return text;
    const box = document.createElement('div');
    box.innerHTML = text;
    return (box.textContent ?? '').trim();
}

function cell(column: Column, row: any): XlsxCell {
    const raw = column.field ? column.field(row) : row?.[column.name];
    if (column.dateFormat && raw) return formatDateTime(raw);
    if (column.enums && raw !== null && raw !== undefined) return column.enums[String(raw)] ?? String(raw);
    // money and plain numbers stay numbers: Excel adds them up
    if ((column.money || typeof raw === 'number') && raw !== '' && raw !== null && raw !== undefined && Number.isFinite(Number(raw))) {
        return Number(raw);
    }
    return plain(raw);
}

function exportReport() {
    const shown = props.columns.filter((column) => column.label && column.name !== 'actions');
    const header = shown.map((column) => column.label);
    const lines = props.rows.map((row) => shown.map((column) => cell(column, row)));
    const when = props.period ? `${props.period[0]} – ${props.period[1]}` : 'за всё время';
    downloadXlsx(`${props.name} ${when}`, header, lines, props.name);
}
</script>
