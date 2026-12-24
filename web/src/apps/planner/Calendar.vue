<script setup lang="ts">
import { BottomSheet, Button, KeyboardShortcutsDialog, Popover, TabButtons, useKeyboardShortcut } from 'frappe-ui';
import { computed, nextTick, ref, watch } from 'vue';
import AppHeader from '../../components/AppHeader.vue';
import PageState from '../../components/PageState.vue';
import { useQuery } from '../../query.ts';
import { isMobile, slim } from '../../session.ts';
import Agenda from './Agenda.vue';
import { addMonth, dateOf, dayOf, monthBegin, now, minutesOf, say, spanOf, timed, todayDay, weekBegin, ymd } from './dates.ts';
import { useItems } from './entries.ts';
import MonthGrid from './MonthGrid.vue';
import { calendarOf, settings } from './meta.ts';
import SearchDialog from './SearchDialog.vue';
import SidePanel from './SidePanel.vue';
import TimeGrid from './TimeGrid.vue';
import type { Item } from './types.ts';
import { anyOpen, detail, editing, itemKey, undoLast } from './ui.ts';

type View = 'day' | 'week' | 'month' | 'agenda';
const names: Record<View, string> = { day: 'Day', week: 'Week', month: 'Month', agenda: 'List' };
const THREE = 3; // a phone shows three days where there is no room for a week
const { q, set } = useQuery();
const isView = (v: string | null): v is View => Boolean(v && v in names);
const view = computed<View>(() => { const v = q('view'), kept = localStorage.getItem('pa-planner-view'); return isView(v) ? v : isView(kept) ? kept : isMobile.value ? 'agenda' : 'month'; });
const day = computed(() => (/^\d{4}-\d\d-\d\d$/.test(q('date')) && !Number.isNaN(dayOf(q('date'))) ? dayOf(q('date')) : todayDay()));
const go = (d: number, v: View = view.value) => { localStorage.setItem('pa-planner-view', v); set({ view: v, date: d === todayDay() ? '' : dateOf(d) }); };

const weeks = computed(() => Math.ceil((addMonth(monthBegin(day.value), 1) - weekBegin(monthBegin(day.value))) / 7));
const LIST = 60;
const range = computed(() => {
  const d = day.value;
  if (view.value === 'day') return { from: d, to: d };
  if (view.value === 'week') return isMobile.value ? { from: d, to: d + THREE - 1 } : { from: weekBegin(d), to: weekBegin(d) + 6 };
  if (view.value === 'agenda') return { from: d, to: d + LIST - 1 };
  const from = weekBegin(monthBegin(d));
  return { from, to: from + weeks.value * 7 - 1 };
});
const { data, items, error, reload } = useItems(() => range.value);

const title = computed(() => {
  const { from, to } = range.value, year = { month: 'long', year: 'numeric' } as const;
  if (view.value === 'day') return say(from, isMobile.value ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', ...year });
  if (view.value !== 'week' || ymd(from).m === ymd(to).m) return say(view.value === 'month' ? day.value : from, isMobile.value ? { month: 'short', year: 'numeric' } : year);
  return `${say(from, { month: 'short', ...(ymd(from).y === ymd(to).y ? {} : { year: 'numeric' }) })} – ${say(to, { month: 'short', year: 'numeric' })}`;
});
const step = (n: number) => go(view.value === 'day' ? day.value + n : view.value === 'week' ? day.value + (isMobile.value ? THREE : 7) * n : view.value === 'agenda' ? day.value + 30 * n : addMonth(monthBegin(day.value), n));
const onToday = computed(() => todayDay() >= range.value.from && todayDay() <= range.value.to);

/** A new event at the next full hour, on the day in view. */
function add() {
  const today = onToday.value, d = today ? todayDay() : view.value === 'month' ? monthBegin(day.value) : day.value;
  const from = today ? Math.min(23 * 60, Math.ceil((minutesOf(now.value) + 1) / 60) * 60) : 9 * 60;
  editing.value = { start: { when: timed(d, from, from + settings.value.length) } };
}

const searching = ref(false), help = ref(false);
/** Opens a found event where it is, once its day is on the page. */
const wanted = ref<Item | null>(null);
function find(i: Item) { searching.value = false; wanted.value = i; go(spanOf(i).day, view.value === 'month' ? 'month' : view.value); if (calendarOf(i.calendar_id)?.visible === false) wanted.value = null; }
watch([wanted, data], async () => {
  const w = wanted.value, item = w && items.value.find((x) => itemKey(x) === itemKey(w));
  if (!item) return;
  wanted.value = null;
  await nextTick();
  const el = [...document.querySelectorAll<HTMLElement>('[data-key]')].find((x) => x.dataset.key === itemKey(item)) ?? document.querySelector(`[data-day="${spanOf(item).day}"]`); // a full day in the month hides some
  if (!el) return;
  el.scrollIntoView({ block: 'nearest' });
  detail.value = { item, el };
}, { flush: 'post' });

/** The small month and the calendars stand in PA's sidebar, or behind a button where there is none. */
const beside = computed(() => !isMobile.value && !slim.value);
const side = ref(false);
const jump = (d: number) => { side.value = false; go(d); };

const free = () => !anyOpen() && !searching.value && !side.value;
type Combo = Exclude<Parameters<typeof useKeyboardShortcut>[0], unknown[]>['combo'];
const key = (combo: Combo, description: string, handler: () => void) => useKeyboardShortcut({ combo, description, group: 'Calendar', enabled: free, handler });
key('N', 'New event', add); key('T', 'Go to today', () => go(todayDay()));
key('D', 'Day', () => go(day.value, 'day')); key('W', 'Week', () => go(day.value, 'week')); key('M', 'Month', () => go(day.value, 'month')); key('L', 'List', () => go(day.value, 'agenda'));
key('ArrowLeft', 'Back', () => step(-1)); key('ArrowRight', 'Forward', () => step(1));
key('Slash', 'Search', () => { searching.value = true; }); key('Mod+Z', 'Undo the last change', undoLast); key('Shift+Slash', 'Show the shortcuts', () => { help.value = true; });
const tabs = computed(() => (Object.keys(names) as View[]).map((value) => ({ value, label: value === 'week' && isMobile.value ? '3 days' : names[value] })));
const strip = computed(() => Array.from({ length: 7 }, (_, i) => weekBegin(day.value) + i));
</script>
<template>
  <AppHeader :title="title">
    <Button variant="ghost" icon="lucide-chevron-left" label="Back" @click="step(-1)" />
    <Button label="Today" :disabled="onToday && view !== 'day' && view !== 'agenda' ? true : day === todayDay()" @click="go(todayDay())" />
    <Button variant="ghost" icon="lucide-chevron-right" label="Forward" @click="step(1)" />
    <TabButtons :model-value="view" :options="tabs" class="mx-1" @update:model-value="(v) => go(day, v as View)" />
    <Button variant="ghost" icon="lucide-search" label="Search" tooltip="Search (/)" @click="searching = true" />
    <Popover v-if="!beside" v-model:open="side" align="end">
      <template #trigger><Button variant="ghost" icon="lucide-calendars" label="Calendars" tooltip="Calendars" /></template>
      <SidePanel class="w-64 p-3" :day="day" :from="range.from" :to="range.to" @pick="jump" />
    </Popover>
    <Button variant="solid" icon-left="lucide-plus" label="New" @click="add" />
    <template #mobile><Button variant="ghost" icon="lucide-calendars" label="Calendars" @click="side = true" /><Button variant="ghost" icon="lucide-search" label="Search" @click="searching = true" /><Button variant="solid" icon="lucide-plus" label="New event" @click="add" /></template>
  </AppHeader>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <div v-else class="flex min-h-0 flex-1 flex-col gap-3 px-2 pb-2 pt-3 sm:px-5 sm:pb-4" :class="isMobile ? 'h-[calc(100dvh-7.5rem)]' : 'h-[calc(100dvh-3.5rem)]'">
    <div v-if="isMobile" class="flex items-center gap-1">
      <TabButtons :model-value="view" :options="tabs" fluid class="flex-1" @update:model-value="(v) => go(day, v as View)" />
      <Button variant="ghost" icon="lucide-chevron-left" label="Back" @click="step(-1)" /><Button variant="ghost" icon="lucide-calendar-check" label="Today" @click="go(todayDay())" /><Button variant="ghost" icon="lucide-chevron-right" label="Forward" @click="step(1)" />
    </div>
    <div v-if="isMobile && view === 'day'" class="grid grid-cols-7">
      <button v-for="d in strip" :key="d" type="button" class="flex flex-col items-center gap-1 rounded-4 py-1 text-xs text-ink-gray-5" :aria-label="say(d, { weekday: 'long', day: 'numeric', month: 'long' })" :aria-current="d === day ? 'date' : undefined" @click="go(d)">
        {{ say(d, { weekday: 'narrow' }) }}<span class="pl-disc text-base-medium" :class="d === day ? 'today' : d === todayDay() ? 'text-ink-red-6' : 'text-ink-gray-8'">{{ ymd(d).d }}</span>
      </button>
    </div>
    <MonthGrid v-if="view === 'month'" :day="day" :weeks="weeks" :items="items" @day="(d) => go(d, 'day')" />
    <Agenda v-else-if="view === 'agenda'" :first="range.from" :days="LIST" :items="items" @day="(d) => go(d, 'day')"><template #empty><Button label="New event" icon-left="lucide-plus" @click="add" /></template></Agenda>
    <TimeGrid v-else :first="range.from" :days="range.to - range.from + 1" :items="items" @day="(d) => go(d, 'day')" />
  </div>
  <Teleport v-if="beside" to="#app-side" defer><SidePanel :day="day" :from="range.from" :to="range.to" @pick="go" /></Teleport>
  <BottomSheet v-if="isMobile" v-model:open="side" title="Calendars"><SidePanel class="p-4" :day="day" :from="range.from" :to="range.to" @pick="jump" /></BottomSheet>
  <SearchDialog v-if="searching" @close="searching = false" @pick="find" />
  <KeyboardShortcutsDialog v-model:open="help" />
</template>
