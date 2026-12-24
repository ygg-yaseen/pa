<script setup lang="ts">
import { Button, useKeyboardShortcut } from 'frappe-ui';
import { computed, ref, useTemplateRef } from 'vue';
import AppHeader from '../../components/AppHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageState from '../../components/PageState.vue';
import { useQuery } from '../../query.ts';
import { isMobile, isNarrow, slim } from '../../session.ts';
import AgendaRow from './AgendaRow.vue';
import DayNote from './DayNote.vue';
import { dateOf, dayOf, momentOn, nearby, nearText, say, todayDay, ymd } from './dates.ts';
import { useEntries } from './entries.ts';
import HabitStrip from './HabitStrip.vue';
import { byPlace } from './layout.ts';
import MiniMonth from './MiniMonth.vue';
import OtherList from './OtherList.vue';
import { useAppDays } from './others.ts';
import ReminderHint from './ReminderHint.vue';
import TaskAdd from './TaskAdd.vue';
import TaskGroup from './TaskGroup.vue';
import { byDay, putAllOn, useTasks } from './tasks.ts';
import TimeGrid from './TimeGrid.vue';
import { anyOpen, newEvent, searching } from './ui.ts';

/** One day: what is left from before, what is to do, what is done, and beside it the hours. */
const { q, set } = useQuery();
const day = computed(() => (/^\d{4}-\d\d-\d\d$/.test(q('date')) && !Number.isNaN(dayOf(q('date'))) ? dayOf(q('date')) : todayDay()));
const isToday = computed(() => day.value === todayDay());
const go = (d: number) => set({ date: d === todayDay() ? '' : dateOf(d) });

const { tasks, data, error, reload } = useTasks(() => {
  const on = `from=${dateOf(day.value)}&to=${dateOf(day.value)}`;
  return isToday.value ? `open=1&${on}&since=${momentOn(day.value, 0).toISOString()}` : on;
});
const { entries } = useEntries(() => ({ from: day.value, to: day.value }));
/** Card payments and the like: today also those that were missed, and those of the next days. */
const SOON = 7;
const others = useAppDays(() => (isToday.value ? `to=${dateOf(day.value + SOON)}` : `from=${dateOf(day.value)}&to=${dateOf(day.value)}`));
const due = computed(() => others.value.some((d) => !d.done && dayOf(d.day) <= day.value));
const open = computed(() => tasks.value.filter((t) => t.done_at === null));
const groups = computed(() => {
  if (!isToday.value) return [{ key: 'day', name: 'To do', tasks: open.value }].filter((g) => g.tasks.length);
  return byDay(open.value, day.value).filter((g) => g.key === 'late' || g.key === 'day0').map((g) => (g.key === 'day0' ? { ...g, name: 'To do' } : g));
});
const done = computed(() => tasks.value.filter((t) => t.done_at !== null).toSorted((a, b) => b.done_at!.localeCompare(a.done_at!)));
const waiting = computed(() => (isToday.value ? open.value.filter((t) => t.due === null) : []));
const more = ref(false);

const events = computed(() => entries.value.filter((e) => e.item && e.day <= day.value && (e.bar ? e.last : e.day) >= day.value).sort(byPlace));
/** What is to do at no certain time stands in the list already. */
const hours = computed(() => entries.value.filter((e) => !(e.todo && e.bar)));
const left = computed(() => groups.value.reduce((n, g) => n + g.tasks.length, 0));
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = computed(() => [events.value.length ? count(events.value.length, 'event') : 'No events', left.value ? `${count(left.value, 'task')} to do` : '', done.value.length ? `${done.value.length} done` : ''].filter(Boolean).join(' · '));

const add = useTemplateRef('add');
type Combo = Exclude<Parameters<typeof useKeyboardShortcut>[0], unknown[]>['combo'];
const key = (combo: Combo, description: string, handler: () => void) => useKeyboardShortcut({ combo, description, group: 'Today', enabled: () => !anyOpen(), handler });
key('N', 'New task', () => add.value?.focus()); key('E', 'New event', () => newEvent(day.value)); key('T', 'Go to today', () => go(todayDay()));
key('ArrowLeft', 'The day before', () => go(day.value - 1)); key('ArrowRight', 'The next day', () => go(day.value + 1));
</script>
<template>
  <AppHeader :title="Math.abs(day - todayDay()) < 7 ? nearText(day) : say(day, { weekday: 'long' })">
    <Button variant="ghost" icon="lucide-chevron-left" label="The day before" @click="go(day - 1)" />
    <Button label="Today" :disabled="isToday" @click="go(todayDay())" />
    <Button variant="ghost" icon="lucide-chevron-right" label="The next day" @click="go(day + 1)" />
    <Button variant="ghost" icon="lucide-search" label="Search" tooltip="Search (/)" @click="searching = true" />
    <Button variant="solid" icon-left="lucide-plus" label="New event" @click="newEvent(day)" />
    <template #mobile><Button variant="ghost" icon="lucide-search" label="Search" @click="searching = true" /><Button variant="solid" icon="lucide-plus" label="New event" @click="newEvent(day)" /></template>
  </AppHeader>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <div v-else class="flex min-h-0 flex-1" :class="!isNarrow && 'h-[calc(100dvh-3.5rem)]'">
    <div class="min-w-0 flex-1" :class="!isNarrow && 'overflow-y-auto'">
      <div class="page mx-auto max-w-3xl">
        <header class="flex items-center gap-2 px-2">
          <div class="min-w-0 flex-1"><h2 class="text-2xl-semibold text-ink-gray-9">{{ say(day, { weekday: 'long', day: 'numeric', month: 'long', ...(ymd(day).y === ymd(todayDay()).y ? {} : { year: 'numeric' }) }) }}</h2><p class="mt-1 text-base text-ink-gray-6">{{ sum }}</p></div>
          <template v-if="isMobile"><Button variant="ghost" icon="lucide-chevron-left" label="The day before" @click="go(day - 1)" /><Button v-if="!isToday" variant="ghost" icon="lucide-calendar-check" label="Today" @click="go(todayDay())" /><Button variant="ghost" icon="lucide-chevron-right" label="The next day" @click="go(day + 1)" /></template>
        </header>
        <ReminderHint v-if="isToday" />
        <TaskAdd ref="add" :start="{ due: dateOf(day) }" :placeholder="isToday ? 'Add a task for today' : `Add a task for ${nearby(day)}`" />
        <section v-if="isNarrow && events.length" class="flex flex-col gap-1"><h2 class="px-2 pb-1 text-base-semibold text-ink-gray-8">Schedule</h2><AgendaRow v-for="e in events" :key="e.key" :entry="e" :day="day" /></section>
        <TaskGroup v-for="g in groups" :key="g.key" :name="g.name" :tasks="g.tasks" :late="g.key === 'late'" :hide-day="g.key !== 'late'">
          <template v-if="g.key === 'late'" #actions><Button variant="ghost" label="Move all to today" @click="putAllOn(g.tasks, day)" /></template>
        </TaskGroup>
        <OtherList :days="others" />
        <EmptyState v-if="!left && !due" :icon="done.length ? 'lucide-circle-check-big' : 'lucide-sun'" :title="done.length ? 'Everything is done' : 'Nothing to do'" :text="done.length ? undefined : 'Add a task above, or give one of your other tasks this day.'" />
        <HabitStrip :day="day" />
        <TaskGroup v-if="done.length" name="Done" :tasks="done" hide-day />
        <section v-if="waiting.length">
          <Button variant="ghost" :icon-left="more ? 'lucide-chevron-down' : 'lucide-chevron-right'" :label="`${count(waiting.length, 'task')} without a day`" :aria-expanded="more" @click="more = !more" />
          <TaskGroup v-if="more" class="mt-1" :tasks="waiting" />
        </section>
        <DayNote :key="day" :day="day" />
      </div>
    </div>
    <aside v-if="!isNarrow" class="flex w-[24rem] shrink-0 flex-col border-s border-outline-gray-1 pb-4 pe-3 ps-2 pt-3 xl:w-[28rem]" aria-label="Schedule"><TimeGrid :first="day" :days="1" :entries="hours" /></aside>
  </div>
  <Teleport v-if="!isMobile && !slim" to="#app-side" defer><MiniMonth :day="day" :from="day" :to="day" @pick="go" /></Teleport>
</template>
