<script setup lang="ts">
import { Button, useKeyboardShortcut } from 'frappe-ui';
import { computed, ref } from 'vue';
import AppHeader from '../../components/AppHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageState from '../../components/PageState.vue';
import { useQuery } from '../../query.ts';
import { isMobile } from '../../session.ts';
import { dateOf, dayOf, say, todayDay, weekBegin, ymd } from './dates.ts';
import HabitDialog from './HabitDialog.vue';
import { type Habit, isDue, oftenText, streakText, useHabits } from './habits.ts';
import { anyOpen, searching } from './ui.ts';

/** A week of every habit, to tick off and to look back on. */
const { q, set } = useQuery();
const first = computed(() => weekBegin(/^\d{4}-\d\d-\d\d$/.test(q('date')) && !Number.isNaN(dayOf(q('date'))) ? dayOf(q('date')) : todayDay()));
const week = computed(() => Array.from({ length: 7 }, (_, i) => first.value + i));
const thisWeek = computed(() => first.value === weekBegin(todayDay()));
const go = (d: number) => set({ date: d === weekBegin(todayDay()) ? '' : dateOf(d) });
const step = (n: number) => { if (n < 0 || !thisWeek.value) void go(first.value + 7 * n); };

const { data, error, reload, toggle } = useHabits(() => ({ from: first.value, to: first.value + 6 }));
const editing = ref<{ habit?: Habit } | null>(null);
const title = computed(() => {
  const last = first.value + 6, year = ymd(last).y === ymd(todayDay()).y ? {} : { year: 'numeric' } as const;
  return `${say(first.value, { day: 'numeric', ...(ymd(first.value).m === ymd(last).m ? {} : { month: 'long' }) })} – ${say(last, { day: 'numeric', month: 'long', ...year })}`;
});
const often = (h: Habit) => (h.times === null ? oftenText(h) : `${h.done.length} of ${h.times} ${thisWeek.value ? 'this' : 'that'} week`);
const label = (h: Habit, d: number) => `${h.name}, ${say(d, { weekday: 'long', day: 'numeric', month: 'long' })}`;

type Combo = Exclude<Parameters<typeof useKeyboardShortcut>[0], unknown[]>['combo'];
const key = (combo: Combo, description: string, handler: () => void) => useKeyboardShortcut({ combo, description, group: 'Habits', enabled: () => !anyOpen() && !editing.value, handler });
key('N', 'New habit', () => { editing.value = {}; }); key('T', 'Go to this week', () => go(weekBegin(todayDay())));
key('ArrowLeft', 'The week before', () => step(-1)); key('ArrowRight', 'The next week', () => step(1));
</script>
<template>
  <AppHeader title="Habits">
    <Button variant="ghost" icon="lucide-chevron-left" label="The week before" @click="step(-1)" />
    <Button label="This week" :disabled="thisWeek" @click="go(weekBegin(todayDay()))" />
    <Button variant="ghost" icon="lucide-chevron-right" label="The next week" :disabled="thisWeek" @click="step(1)" />
    <Button variant="ghost" icon="lucide-search" label="Search" tooltip="Search (/)" @click="searching = true" />
    <Button variant="solid" icon-left="lucide-plus" label="New habit" @click="editing = {}" />
    <template #mobile><Button variant="solid" icon="lucide-plus" label="New habit" @click="editing = {}" /></template>
  </AppHeader>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <div v-else class="page max-w-4xl">
    <EmptyState v-if="!data.length" icon="lucide-target" title="No habits yet" text="Read, walk, call home: tick them off day by day and see how long you keep it up."><Button variant="solid" icon-left="lucide-plus" label="New habit" @click="editing = {}" /></EmptyState>
    <template v-else>
      <header class="flex items-center gap-2 px-1">
        <h2 class="flex-1 text-xl-semibold text-ink-gray-9">{{ title }}</h2>
        <template v-if="isMobile"><Button variant="ghost" icon="lucide-chevron-left" label="The week before" @click="step(-1)" /><Button variant="ghost" icon="lucide-chevron-right" label="The next week" :disabled="thisWeek" @click="step(1)" /></template>
      </header>
      <section class="panel pl-habits">
        <div aria-hidden="true"><div class="days text-sm text-ink-gray-5"><span v-for="d in week" :key="d" class="flex flex-col items-center gap-0.5 py-2">{{ say(d, { weekday: isMobile ? 'narrow' : 'short' }) }}<span class="pl-disc text-base-medium" :class="d === todayDay() ? 'today' : 'text-ink-gray-7'">{{ ymd(d).d }}</span></span></div></div>
        <article v-for="h in data" :key="h.id" class="group border-t border-outline-gray-1" :style="{ '--hex': h.color }">
          <button type="button" class="name flex min-w-0 flex-col rounded-4 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :aria-label="`Change ${h.name}`" @click="editing = { habit: h }">
            <span class="flex w-full min-w-0 items-center gap-2 text-base-medium text-ink-gray-9"><span class="size-2.5 shrink-0 rounded-full bg-[--hex]" aria-hidden="true" /><span class="truncate">{{ h.name }}</span><span class="lucide-pencil size-3.5 shrink-0 text-ink-gray-5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" /></span>
            <span class="mt-0.5 ps-[18px] text-p-sm text-ink-gray-6">{{ often(h) }}</span>
          </button>
          <div class="days">
            <button v-for="d in week" :key="d" type="button" role="checkbox" class="pl-habit" :class="{ done: h.done.includes(d), rest: !isDue(h, d) }" :aria-checked="h.done.includes(d)" :aria-label="label(h, d)" :disabled="d > todayDay()" @click="toggle(h, d)"><span class="lucide-check" aria-hidden="true" /></button>
          </div>
          <p class="streak text-p-sm text-ink-gray-6">
            <span class="flex items-center gap-1.5 text-base-medium" :class="h.streak ? 'text-ink-gray-9' : 'text-ink-gray-5'"><span class="lucide-flame size-4" :class="h.streak ? 'text-ink-amber-6' : 'text-ink-gray-4'" aria-hidden="true" />{{ streakText(h) }}<span class="sr-only"> in a row</span></span>
            <span v-if="h.best > h.streak">Best: {{ streakText(h, h.best) }}</span>
          </p>
        </article>
      </section>
    </template>
  </div>
  <HabitDialog v-if="editing" v-bind="editing" :others="data ?? []" @close="editing = null" />
</template>
