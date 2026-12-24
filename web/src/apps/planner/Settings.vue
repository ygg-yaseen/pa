<script setup lang="ts">
import { Button, Select, TimePicker, toast } from 'frappe-ui';
import { ref } from 'vue';
import { patch } from '../../api.ts';
import AppHeader from '../../components/AppHeader.vue';
import CalendarDialog from './CalendarDialog.vue';
import CalendarSelect from './CalendarSelect.vue';
import { clockFormat } from './dates.ts';
import { calendars, reloadMeta, settings } from './meta.ts';
import { reminderText } from './reminders.ts';
import { base, type Calendar, type Settings } from './types.ts';

const editing = ref<{ calendar?: Calendar } | null>(null);
/** Each choice is kept as soon as it is made. */
async function save(o: Partial<Settings>) {
  try { await patch(`${base}/settings`, o); } catch (e) { toast.error((e as Error).message); }
  await reloadMeta();
}
const lengths = [15, 30, 45, 60, 90, 120].map((m) => ({ value: String(m), label: m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours` }));
</script>
<template>
  <AppHeader title="Planner settings" />
  <div class="page max-w-3xl">
    <section class="panel flex flex-col gap-4 p-5">
      <h2 class="text-lg-semibold">Calendar</h2>
      <div class="grid gap-4 sm:grid-cols-2">
        <Select label="Week starts on" :model-value="String(settings.week_start)" :options="[{ label: 'Sunday', value: '0' }, { label: 'Monday', value: '1' }, { label: 'Saturday', value: '6' }]" @update:model-value="(v) => save({ week_start: Number(v) })" />
        <Select label="Clock" :model-value="settings.clock" :options="[{ label: '4:30 pm', value: '12' }, { label: '16:30', value: '24' }]" @update:model-value="(v) => save({ clock: v as '12' | '24' })" />
        <TimePicker label="Day starts at" :model-value="settings.day_start" :interval="30" :format="clockFormat()" :clearable="false" @update:model-value="(v) => v && v !== settings.day_start && save({ day_start: v })" />
        <TimePicker label="Day ends at" :model-value="settings.day_end" :interval="30" :format="clockFormat()" :clearable="false" @update:model-value="(v) => v && v !== settings.day_end && save({ day_end: v })" />
        <Select label="New events last" :model-value="String(settings.length)" :options="lengths" @update:model-value="(v) => save({ length: Number(v) })" />
        <CalendarSelect label="Add new events to" :model-value="settings.default_calendar" @update:model-value="(v) => save({ default_calendar: v })" />
      </div>
    </section>
    <section class="panel flex flex-col gap-3 p-5">
      <div class="flex items-center justify-between"><h2 class="text-lg-semibold">Calendars</h2><Button icon-left="lucide-plus" label="Add" @click="editing = {}" /></div>
      <ul class="divide-y divide-outline-gray-1">
        <li v-for="c in calendars" :key="c.id" class="flex items-center gap-3 py-2.5">
          <span class="size-3 shrink-0 rounded-full" :style="{ background: c.color }" aria-hidden="true" />
          <div class="min-w-0 flex-1"><p class="truncate text-base-medium">{{ c.name }}</p><p class="mt-0.5 text-p-sm text-ink-gray-6">{{ c.reminders.length ? `Reminds you ${c.reminders.map((m) => reminderText(m, false).toLowerCase()).join(', ')}` : 'No reminders' }}</p></div>
          <Button variant="ghost" label="Change" @click="editing = { calendar: c }" />
        </li>
      </ul>
    </section>
    <CalendarDialog v-if="editing" v-bind="editing" @close="editing = null" />
  </div>
</template>
