<script setup lang="ts">
import { Button, Select, TimePicker, toast } from 'frappe-ui';
import { ref } from 'vue';
import { patch } from '../../api.ts';
import AppHeader from '../../components/AppHeader.vue';
import { isMobile } from '../../session.ts';
import CalendarDialog from './CalendarDialog.vue';
import CalendarSelect from './CalendarSelect.vue';
import { clockFormat } from './dates.ts';
import { google } from './google.ts';
import GooglePanel from './GooglePanel.vue';
import { calendars, reloadMeta, settings } from './meta.ts';
import MoveCalendar from './MoveCalendar.vue';
import ReminderPanel from './ReminderPanel.vue';
import { reminderText } from './reminders.ts';
import { base, type Calendar, type Settings } from './types.ts';

const editing = ref<{ calendar?: Calendar } | null>(null);
const moving = ref<Calendar | null>(null);
/** Where a calendar lives, once there is more than one place */
const home = (c: Calendar) => (c.google_id ? 'Google · ' : google.value?.connected && c.writable ? 'Only in PA · ' : '');
const movable = (c: Calendar) => c.writable && !c.google_id && calendars.value.some((k) => k.google_id && k.writable);
/** Counts the choices that were refused: the fields are drawn anew then, to show what is kept. */
const refused = ref(0);
/** Each choice is kept as soon as it is made. */
async function save(o: Partial<Settings>) {
  try { await patch(`${base}/settings`, o); } catch (e) { toast.error((e as Error).message); refused.value++; }
  await reloadMeta();
}
const lengths = [15, 30, 45, 60, 90, 120].map((m) => ({ value: String(m), label: m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours` }));
</script>
<template>
  <AppHeader title="Planner settings" />
  <div class="page max-w-3xl">
    <GooglePanel />
    <ReminderPanel :key="refused" @save="save" />
    <section class="panel flex flex-col gap-4 p-5">
      <h2 class="text-lg-semibold">Calendar</h2>
      <div :key="refused" class="grid gap-4 sm:grid-cols-2">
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
          <div class="min-w-0 flex-1"><p class="truncate text-base-medium">{{ c.name }}</p><p class="mt-0.5 text-p-sm text-ink-gray-6">{{ home(c) }}{{ c.writable ? '' : 'Can only be read · ' }}{{ c.reminders.length ? `Reminds you ${c.reminders.map((m) => reminderText(m, false).toLowerCase()).join(', ')}` : 'No reminders' }}</p><Button v-if="isMobile && movable(c)" class="mt-2" label="Move to Google" @click="moving = c" /></div>
          <Button v-if="!isMobile && movable(c)" label="Move to Google" @click="moving = c" />
          <Button variant="ghost" label="Change" @click="editing = { calendar: c }" />
        </li>
      </ul>
    </section>
    <CalendarDialog v-if="editing" v-bind="editing" @close="editing = null" />
    <MoveCalendar v-if="moving" :calendar="moving" @close="moving = null" />
  </div>
</template>
