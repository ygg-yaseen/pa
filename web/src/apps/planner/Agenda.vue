<script setup lang="ts">
import { computed } from 'vue';
import EmptyState from '../../components/EmptyState.vue';
import AgendaRow from './AgendaRow.vue';
import { nearText, say, todayDay, ymd } from './dates.ts';
import type { Entry } from './entries.ts';
import { byPlace } from './layout.ts';

/** The days that have something on them, as a list. */
const props = defineProps<{ first: number; days: number; entries: Entry[] }>();
const emit = defineEmits<{ day: [number] }>();
const list = computed(() => Array.from({ length: props.days }, (_, n) => props.first + n)
  .map((day) => ({ day, entries: props.entries.filter((e) => e.day <= day && (e.bar ? e.last : e.day) >= day).sort(byPlace) })).filter((d) => d.entries.length));
</script>
<template>
  <div class="min-h-0 flex-1 overflow-y-auto">
    <EmptyState v-if="!list.length" icon="lucide-calendar" title="Nothing planned" text="No events or tasks in these weeks."><slot name="empty" /></EmptyState>
    <template v-for="(d, n) in list" :key="d.day">
      <h2 v-if="n && ymd(d.day).m !== ymd(list[n - 1].day).m" class="px-1 pb-2 pt-5 text-lg-semibold">{{ say(d.day, { month: 'long', year: 'numeric' }) }}</h2>
      <section class="flex flex-col gap-1 border-t border-outline-gray-1 py-2 first:border-t-0 sm:flex-row sm:gap-4" :aria-label="say(d.day, { weekday: 'long', day: 'numeric', month: 'long' })">
        <button type="button" class="flex shrink-0 items-center gap-2 self-start rounded-4 p-1 text-start hover:bg-surface-gray-2 sm:w-40" @click="emit('day', d.day)">
          <span class="pl-disc text-base-semibold" :class="d.day === todayDay() && 'today'">{{ ymd(d.day).d }}</span><span class="text-base text-ink-gray-6">{{ Math.abs(d.day - todayDay()) < 2 ? nearText(d.day) : say(d.day, { weekday: 'long' }) }}</span>
        </button>
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <AgendaRow v-for="e in d.entries" :key="e.key" :entry="e" :day="d.day" />
        </div>
      </section>
    </template>
  </div>
</template>
