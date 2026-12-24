<script setup lang="ts">
import { Select } from 'frappe-ui';
import { computed } from 'vue';
import { calendarOf, usable } from './meta.ts';

defineProps<{ label?: string; disabled?: boolean }>();
const value = defineModel<number | null>({ required: true });
const options = computed(() => usable.value.map((c) => ({ label: c.name, value: c.id, color: c.color })));
</script>
<template>
  <Select v-model="value" :label="label" :aria-label="label ?? 'Calendar'" :options="options" :disabled="disabled">
    <template #prefix><span class="size-2.5 rounded-full" :style="{ background: value ? calendarOf(value)?.color : undefined }" aria-hidden="true" /></template>
    <template #item-prefix="{ item }"><span class="size-2.5 rounded-full" :style="{ background: item.color }" aria-hidden="true" /></template>
  </Select>
</template>
