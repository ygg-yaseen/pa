<script setup lang="ts">
import { Select } from 'frappe-ui';
import { computed } from 'vue';
import { listOf, lists } from './meta.ts';

defineProps<{ label?: string }>();
const value = defineModel<number>({ required: true });
const options = computed(() => lists.value.map((l) => ({ label: l.name, value: l.id, color: l.color })));
</script>
<template>
  <Select v-model="value" :label="label" :aria-label="label ?? 'List'" :options="options">
    <template #prefix><span class="size-2.5 rounded-full" :style="{ background: listOf(value)?.color }" aria-hidden="true" /></template>
    <template #item-prefix="{ item }"><span class="size-2.5 rounded-full" :style="{ background: item.color }" aria-hidden="true" /></template>
  </Select>
</template>
