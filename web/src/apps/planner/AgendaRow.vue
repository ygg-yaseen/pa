<script setup lang="ts">
import { computed } from 'vue';
import { clock, clockRange, WHOLE_DAY } from './dates.ts';
import { type Entry, isOpen, openCard } from './entries.ts';
import EntryMark from './EntryMark.vue';
import { calendarOf, listOf } from './meta.ts';
import { others } from './others.ts';

/** An event, a task or something from another app on one line: when, what, and where it belongs. */
const props = defineProps<{ entry: Entry; day: number }>();
const e = computed(() => props.entry);
const times = computed(() => {
  const { task, other, bar, from, to, when, last, day } = e.value;
  if (other) return other.done?.word ?? 'Due';
  if (task && !task.minutes) return bar ? 'Task' : clock(from);
  return when.all_day ? 'All day' : bar ? (props.day === day ? `From ${clock(from)}` : props.day === last ? `Until ${clock(to % WHOLE_DAY)}` : 'All day') : clockRange(from, to);
});
const home = computed(() => {
  const { item, task, other, bar, day, last } = e.value;
  if (bar && last > day) return `Day ${props.day - day + 1} of ${last - day + 1}`;
  return (item ? calendarOf(item.calendar_id) : task ? listOf(task.list_id) : others.value.find((o) => o.id === other?.app))?.name;
});
</script>
<template>
  <button :data-key="e.key" type="button" class="pl-event items-stretch p-1.5" :class="{ over: e.over, free: e.free, todo: e.todo, open: isOpen(e) }" :style="{ '--hex': e.hex }" @click="openCard(e, $event.currentTarget as Element)">
    <EntryMark :entry="e" class="mt-0.5 !self-start" />
    <span class="grid min-w-0 flex-1 gap-x-4 sm:items-baseline" :class="e.todo ? 'sm:grid-cols-[calc(9rem-9px)_minmax(0,1fr)_auto]' : 'sm:grid-cols-[9rem_minmax(0,1fr)_auto]'">
      <span class="order-2 text-sm tabular-nums text-ink-gray-6 sm:order-1">{{ times }}</span>
      <span class="order-1 min-w-0 sm:order-2"><span class="block truncate text-base-medium">{{ e.title }}</span><span v-if="e.item?.location" class="block truncate text-sm text-ink-gray-6">{{ e.item.location }}</span></span>
      <span class="order-3 hidden text-sm text-ink-gray-5 sm:block">{{ home }}</span>
    </span>
  </button>
</template>
