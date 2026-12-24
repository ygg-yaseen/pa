<script setup lang="ts">
import { Button, FormLabel, Select } from 'frappe-ui';
import { computed } from 'vue';
import { reminderChoices, reminderText } from './reminders.ts';

/** null means: as the calendar does. */
const props = defineProps<{ allDay: boolean; standard: number[]; label?: string; usual?: string; fixed?: boolean }>();
const value = defineModel<number[] | null>({ required: true });
const rows = computed(() => value.value ?? []);
const standing = computed(() => props.usual ?? (props.allDay || !props.standard.length ? 'No reminder' : props.standard.map((m) => reminderText(m, false)).join(', ')));
const options = (own: number) => [...new Set([...reminderChoices(props.allDay), own])].sort((a, b) => a - b).map((m) => ({ label: m === 0 && props.usual ? props.usual : reminderText(m, props.allDay), value: String(m) }));
const set = (i: number, m: string) => { value.value = rows.value.map((x, n) => (n === i ? Number(m) : x)); };
const drop = (i: number) => { value.value = rows.value.filter((_, n) => n !== i); };
const add = () => { value.value = [...rows.value, reminderChoices(props.allDay).find((m) => !rows.value.includes(m) && m >= (props.allDay ? 0 : 10)) ?? 0]; };
</script>
<template>
  <div class="flex flex-col gap-1.5">
    <FormLabel :label="label ?? 'Reminders'" />
    <div v-if="value === null" class="flex min-h-7 items-center gap-2 text-base text-ink-gray-7">{{ standing }}<Button variant="ghost" label="Change" @click="value = allDay ? [900] : standard.length ? [...standard] : [10]" /></div>
    <template v-else>
      <div v-for="(m, i) in rows" :key="i" class="flex items-center gap-1">
        <Select class="flex-1" :model-value="String(m)" :options="options(m)" :aria-label="`Reminder ${i + 1}`" @update:model-value="(x) => set(i, String(x))" />
        <Button variant="ghost" icon="lucide-x" label="Remove reminder" @click="drop(i)" />
      </div>
      <div class="flex min-h-7 items-center gap-2">
        <span v-if="!rows.length" class="text-base text-ink-gray-7">No reminder</span>
        <Button v-if="rows.length < 5" variant="ghost" icon-left="lucide-plus" label="Add" @click="add" />
        <Button v-if="!fixed" variant="ghost" :label="usual ?? 'As the calendar does'" @click="value = null" />
      </div>
    </template>
  </div>
</template>
