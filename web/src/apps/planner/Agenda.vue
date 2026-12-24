<script setup lang="ts">
import { computed } from 'vue';
import EmptyState from '../../components/EmptyState.vue';
import { clock, clockRange, nearText, say, todayDay, WHOLE_DAY, ymd } from './dates.ts';
import { type Entry, entryOf } from './entries.ts';
import { byPlace } from './layout.ts';
import { calendarOf } from './meta.ts';
import type { Item } from './types.ts';
import { detail, itemKey } from './ui.ts';

/** The days that have something on them, as a list. */
const props = defineProps<{ first: number; days: number; items: Item[] }>();
const emit = defineEmits<{ day: [number] }>();
const list = computed(() => {
  const all = props.items.map((i) => entryOf(i));
  return Array.from({ length: props.days }, (_, n) => props.first + n)
    .map((day) => ({ day, entries: all.filter((e) => e.day <= day && (e.bar ? e.last : e.day) >= day).sort(byPlace) })).filter((d) => d.entries.length);
});
const times = (e: Entry, day: number) => (e.when.all_day ? 'All day' : e.bar ? (day === e.day ? `From ${clock(e.from)}` : day === e.last ? `Until ${clock(e.to % WHOLE_DAY)}` : 'All day') : clockRange(e.from, e.to));
const part = (e: Entry, day: number) => (e.bar && e.last > e.day ? `Day ${day - e.day + 1} of ${e.last - e.day + 1}` : '');
const isOpen = (e: Entry) => Boolean(detail.value && itemKey(detail.value.item) === e.key);
</script>
<template>
  <div class="min-h-0 flex-1 overflow-y-auto">
    <EmptyState v-if="!list.length" icon="lucide-calendar" title="Nothing planned" text="No events in these weeks."><slot name="empty" /></EmptyState>
    <template v-for="(d, n) in list" :key="d.day">
      <h2 v-if="n && ymd(d.day).m !== ymd(list[n - 1].day).m" class="px-1 pb-2 pt-5 text-lg-semibold">{{ say(d.day, { month: 'long', year: 'numeric' }) }}</h2>
      <section class="flex flex-col gap-1 border-t border-outline-gray-1 py-2 first:border-t-0 sm:flex-row sm:gap-4" :aria-label="say(d.day, { weekday: 'long', day: 'numeric', month: 'long' })">
        <button type="button" class="flex shrink-0 items-center gap-2 self-start rounded-4 p-1 text-start hover:bg-surface-gray-2 sm:w-40" @click="emit('day', d.day)">
          <span class="pl-disc text-base-semibold" :class="d.day === todayDay() && 'today'">{{ ymd(d.day).d }}</span><span class="text-base text-ink-gray-6">{{ Math.abs(d.day - todayDay()) < 2 ? nearText(d.day) : say(d.day, { weekday: 'long' }) }}</span>
        </button>
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <button v-for="e in d.entries" :key="e.key" :data-key="e.key" type="button" class="pl-event items-stretch p-1.5" :class="{ over: e.over, free: e.free, open: isOpen(e) }" :style="{ '--hex': e.hex }" @click="detail = { item: e.item!, el: $event.currentTarget as Element }">
            <span class="grid min-w-0 flex-1 gap-x-4 sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-baseline">
              <span class="order-2 text-sm tabular-nums text-ink-gray-6 sm:order-1">{{ times(e, d.day) }}</span>
              <span class="order-1 min-w-0 sm:order-2"><span class="block truncate text-base-medium">{{ e.title }}</span><span v-if="e.item?.location" class="block truncate text-sm text-ink-gray-6">{{ e.item.location }}</span></span>
              <span class="order-3 hidden text-sm text-ink-gray-5 sm:block">{{ part(e, d.day) || calendarOf(e.item!.calendar_id)?.name }}</span>
            </span>
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
