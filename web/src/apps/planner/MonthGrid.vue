<script setup lang="ts">
import { Popover } from 'frappe-ui';
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import { clock, clockRange, dateOf, dayText, monthBegin, say, shortClock, spanOf, timed, todayDay, weekBegin, whole, ymd } from './dates.ts';
import { useZone } from './carry.ts';
import { DRAFT, draftEntry, type Entry, moveEntry } from './entries.ts';
import { byPlace, fit, lanes } from './layout.ts';
import TaskCheck from './TaskCheck.vue';
import { planTask, whenOf } from './tasks.ts';
import { anyOpen, detail, draft } from './ui.ts';

/** A whole month. Drag over days to add, an event to another day to move it. */
const props = defineProps<{ day: number; entries: Entry[]; weeks: number }>();
const emit = defineEmits<{ day: [number] }>();
const LANE = 22, TOP = 30;

const grid = useTemplateRef('grid');
const height = ref(600);
const watcher = new ResizeObserver(([e]) => { height.value = e.contentRect.height; });
onMounted(() => { if (grid.value) watcher.observe(grid.value); });

const begin = computed(() => weekBegin(monthBegin(props.day)));
const month = computed(() => ymd(props.day).m);
const room = computed(() => Math.max(1, Math.floor((height.value / props.weeks - TOP - 2) / LANE)));
// An evening that runs past midnight stays on the day it began.
const all = computed(() => [...props.entries, ...(draftEntry.value ? [draftEntry.value] : [])].map((e) => (e.bar ? e : { ...e, last: e.day })));
const rows = computed(() => Array.from({ length: props.weeks }, (_, w) => {
  const first = begin.value + w * 7;
  return { first, days: Array.from({ length: 7 }, (_, i) => first + i), ...fit(lanes(all.value, first, 7), 7, room.value) };
}));
const names = computed(() => rows.value[0].days.map((d) => ({ long: say(d, { weekday: 'long' }), short: say(d, { weekday: 'short' }) })));
const label = (e: Entry) => `${e.task ? (e.over ? 'Done: ' : 'Task: ') : ''}${e.title}, ${e.bar ? '' : `${clockRange(e.from, e.to)}, `}${dayText(e.day)}`;
const isOpen = (e: Entry) => detail.value?.key === e.key;
const full = ref<number | null>(null); // the day whose hidden events are listed
const ofDay = (d: number) => all.value.filter((e) => e.day <= d && e.last >= d).sort(byPlace);

/* ---------- pointer ---------- */

type Drag = { entry: Entry | null; stretch: boolean; from: number; x: number; y: number; on: boolean };
let drag: Drag | null = null, justDragged = false;
const over = shallowRef<{ first: number; last: number; entry: Entry | null; x: number; y: number } | null>(null);
const dayAt = (e: PointerEvent) => {
  const r = grid.value!.getBoundingClientRect(), at = (n: number, size: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor((n / size) * count)));
  return begin.value + at(e.clientY - r.top, r.height, props.weeks) * 7 + at(e.clientX - r.left, r.width, 7);
};
function press(e: PointerEvent, entry: Entry | null = null, stretch = false) {
  if (e.button || e.pointerType === 'touch' || anyOpen() || full.value !== null || entry?.locked) return;
  drag = { entry, stretch, from: dayAt(e), x: e.clientX, y: e.clientY, on: false };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', drop, { once: true });
  window.addEventListener('pointercancel', stop, { once: true });
  window.addEventListener('keydown', escape, true);
}
function move(e: PointerEvent) {
  if (!drag || (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4)) return;
  drag.on = true;
  const to = dayAt(e), by = to - drag.from, d = drag.entry;
  over.value = { entry: d, x: e.clientX, y: e.clientY, ...(!d ? { first: Math.min(drag.from, to), last: Math.max(drag.from, to) } : drag.stretch ? { first: d.day, last: Math.max(d.day, to) } : { first: d.day + by, last: d.last + by }) };
}
function stop() {
  window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', drop); window.removeEventListener('pointercancel', stop); window.removeEventListener('keydown', escape, true);
  drag = null; over.value = null;
}
const settle = () => { justDragged = true; setTimeout(() => { justDragged = false; }); };
function escape(e: KeyboardEvent) { if (e.key === 'Escape') { e.stopPropagation(); settle(); stop(); } }
function drop() {
  const d = drag, o = over.value;
  stop();
  if (!d) return;
  if (!d.on) { if (!d.entry) draft.value = { when: whole(d.from) }; return; }
  settle();
  if (!o) return;
  if (!d.entry) { draft.value = { when: whole(o.first, o.last) }; return; }
  const w = d.entry.when, s = spanOf(w), by = o.first - d.entry.day;
  if (d.stretch ? o.last === d.entry.last : !by) return;
  void moveEntry(d.entry, w.all_day ? whole(o.first, o.last) : timed(s.day + by, s.from, s.to, w.time_zone));
}
/** A task brought here from beside the calendar keeps its time. */
useZone({
  over(e) {
    const r = grid.value!.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return false;
    const day = dayAt(e);
    over.value = { first: day, last: day, entry: null, x: e.clientX, y: e.clientY };
    return true;
  },
  out() { over.value = null; },
  drop(task) { if (over.value) void planTask(task, whenOf({ ...task, due: dateOf(over.value.first) })); },
});
function tap(e: MouseEvent, day: number) { if ((e as PointerEvent).pointerType === 'touch' && !anyOpen()) emit('day', day); }
const card = ({ key, item, task }: Entry, el: Element) => { detail.value = { key, item, task, el }; };
function show(e: MouseEvent, entry: Entry) { if (!justDragged && entry.key !== DRAFT) card(entry, e.currentTarget as Element); }
/** From the list of a full day: that list closes, so the card stands beside the day instead. */
function showFrom(entry: Entry, day: number) { const el = grid.value?.querySelector(`[data-day="${day}"]`); full.value = null; if (el) card(entry, el); }
onUnmounted(() => { stop(); watcher.disconnect(); });
</script>
<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="grid grid-cols-7 border-b border-outline-gray-2 pb-1.5 text-center text-sm text-ink-gray-6" aria-hidden="true"><span v-for="n in names" :key="n.long"><span class="hidden lg:inline">{{ n.long }}</span><span class="lg:hidden">{{ n.short }}</span></span></div>
    <div ref="grid" class="grid min-h-[26rem] flex-1 select-none" :class="over?.entry && 'cursor-grabbing'" :style="{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }">
      <div v-for="row in rows" :key="row.first" class="relative grid grid-cols-7 border-b border-outline-gray-1">
        <div v-for="(d, i) in row.days" :key="d" :data-day="d" class="relative flex min-w-0 flex-col items-center border-outline-gray-1 pt-1" :class="[i && 'border-s', over && d >= over.first && d <= over.last ? 'bg-surface-gray-3' : ymd(d).m !== month && 'bg-surface-gray-1']" @pointerdown.self="press($event)" @click.self="tap($event, d)">
          <button type="button" class="pl-disc text-sm-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :class="[d === todayDay() ? 'today' : ['hover:bg-surface-gray-3', ymd(d).m === month ? 'text-ink-gray-8' : 'text-ink-gray-5']]" :aria-label="`${say(d, { weekday: 'long', day: 'numeric', month: 'long' })}, open the day`" @click="emit('day', d)">{{ ymd(d).d }}</button>
          <Popover v-if="row.more[i]" :open="full === d" side="right" @update:open="(o) => { full = o ? d : null; }">
            <template #trigger><button type="button" class="absolute inset-x-1 truncate rounded-4 px-1 text-start text-xs-medium text-ink-gray-6 hover:bg-surface-gray-3" :style="{ top: `${TOP + (room - 1) * LANE}px`, height: `${LANE - 2}px` }">+{{ row.more[i] }}<span class="hidden sm:inline"> more</span></button></template>
            <div class="flex w-64 flex-col gap-1 p-3">
              <h3 class="pb-1 text-base-semibold">{{ say(d, { weekday: 'long', day: 'numeric', month: 'long' }) }}</h3>
              <button v-for="e in ofDay(d)" :key="e.key" type="button" class="pl-event h-7 items-center p-1 pe-2 text-sm-medium" :class="{ over: e.over, free: e.free, task: e.task }" :style="{ '--hex': e.hex }" @click="showFrom(e, d)"><TaskCheck v-if="e.task" :task="e.task" inner /><span class="min-w-0 flex-1 truncate">{{ e.title }}</span><span v-if="!e.bar" class="text-xs text-ink-gray-6">{{ clock(e.from) }}</span></button>
            </div>
          </Popover>
        </div>
        <button v-for="b in row.shown" :key="b.entry.key" type="button" class="pl-event absolute h-5 items-center px-0.5 text-sm-medium" :class="{ 'on-past': !b.begins, 'goes-on': !b.ends, over: b.entry.over, free: b.entry.free, open: isOpen(b.entry), new: b.entry.key === DRAFT, task: b.entry.task, away: over?.entry?.key === b.entry.key }" :data-key="b.entry.key" :data-draft="b.entry.key === DRAFT ? '' : undefined" :aria-label="label(b.entry)"
          :style="{ '--hex': b.entry.hex, top: `${TOP + b.lane * LANE}px`, insetInlineStart: `calc(${(b.first / 7) * 100}% + 3px)`, width: `calc(${((b.last - b.first + 1) / 7) * 100}% - 6px)` }" @pointerdown="press($event, b.entry)" @click="show($event, b.entry)">
          <TaskCheck v-if="b.entry.task" :task="b.entry.task" inner /><span class="min-w-0 flex-1 truncate">{{ b.entry.title }}</span>
          <span v-if="b.begins && !b.entry.when.all_day" class="pl-time shrink-0 pe-0.5 text-xs text-ink-gray-6"><span class="short">{{ shortClock(b.entry.from) }}</span><span class="long">{{ clock(b.entry.from) }}</span></span>
          <span v-if="b.ends && !b.entry.locked && b.entry.item?.all_day" class="absolute inset-y-0 end-0 w-2 cursor-ew-resize" @pointerdown.stop="press($event, b.entry, true)" />
        </button>
      </div>
    </div>
    <div v-if="over?.entry" class="pl-event new pointer-events-none fixed z-50 h-5 max-w-48 items-center px-0.5 pe-2 text-sm-medium shadow-lg" :style="{ '--hex': over.entry.hex, left: `${over.x + 10}px`, top: `${over.y + 8}px` }"><span class="truncate">{{ over.entry.title }}</span></div>
  </div>
</template>
