<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { clock, clockRange, dayText, minutesOf, now, say, shortClock, timed, toMinutes, todayDay, WHOLE_DAY, whole, zone } from './dates.ts';
import { useZone } from './carry.ts';
import { DRAFT, draftEntry, type Entry, moveEntry } from './entries.ts';
import { blocks, type Block, fit, lanes } from './layout.ts';
import { settings } from './meta.ts';
import TaskCheck from './TaskCheck.vue';
import { lengthOf, planTask } from './tasks.ts';
import { anyOpen, detail, draft } from './ui.ts';

/** One day or several side by side, hour by hour. Drag on an empty place to add, an event to move it, its lower edge to make it longer. */
const props = defineProps<{ first: number; days: number; entries: Entry[] }>();
const emit = defineEmits<{ day: [number] }>();
const HOUR = 48, STEP = 15, LANE = 24;

const scroller = useTemplateRef('scroller'), columns = useTemplateRef('columns'), head = useTemplateRef('head');
const all = computed<Entry[]>(() => [...props.entries, ...(draftEntry.value ? [draftEntry.value] : [])]);
const list = computed(() => Array.from({ length: props.days }, (_, i) => props.first + i));
const byDay = computed(() => list.value.map((day) => ({ day, blocks: blocks(all.value, day) })));

const unfolded = ref(false);
const bars = computed(() => lanes(all.value.filter((e) => e.bar), props.first, props.days));
const rows = computed(() => Math.max(0, ...bars.value.map((b) => b.lane + 1)));
const folded = computed(() => (rows.value > 3 && !unfolded.value ? fit(bars.value, props.days, 3) : { shown: bars.value, more: [] as number[] }));
const barHeight = computed(() => (rows.value > 3 && !unfolded.value ? 3 : Math.max(1, rows.value)) * LANE + 8);

/** In narrow columns, events that overlap also lap over each other a little. That leaves more room for their titles. */
function place(b: Block<Entry>) {
  const left = b.column / b.columns, width = b.column + b.width < b.columns ? Math.min(1 - left, (b.width / b.columns) * (props.days > 1 ? 1.7 : 1)) : b.width / b.columns;
  return { '--hex': b.entry.hex, zIndex: 1 + b.column, top: `${(b.from / 60) * HOUR + 1}px`, height: `${Math.max(20, ((b.to - b.from) / 60) * HOUR - 2)}px`, insetInlineStart: `calc((100% - 8px) * ${left})`, width: `calc((100% - 8px) * ${width})` };
}
/** Lines of text that fit in a block: one means title and time share it. */
const lines = (b: Block<Entry>) => Math.max(1, Math.floor((((b.to - b.from) / 60) * HOUR - 4) / 16));
const label = (e: Entry) => `${e.task ? (e.over ? 'Done: ' : 'Task: ') : ''}${e.title}, ${e.bar ? '' : `${clockRange(e.from, e.to)}, `}${dayText(e.day)}`;
const isOpen = (e: Entry) => detail.value?.key === e.key;
const nowLine = computed(() => ({ day: todayDay(), top: (minutesOf(now.value) / 60) * HOUR }));

/* ---------- pointer ---------- */

type Ghost = { bar: boolean; day: number; last: number; from: number; to: number };
type Drag = { kind: 'add' | 'move' | 'end' | 'stretch'; entry: Entry | null; x: number; y: number; at: Spot; on: boolean };
type Spot = { day: number; minutes: number; bar: boolean };
let drag: Drag | null = null, pointer: PointerEvent | null = null, frame = 0, justDragged = false;
const ghost = shallowRef<Ghost | null>(null);
const dragged = shallowRef<Entry | null>(null);
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
const snap = (n: number, how: (x: number) => number = Math.round, step = STEP) => how(n / step) * step;

function spot(e: PointerEvent): Spot {
  const r = columns.value!.getBoundingClientRect();
  return {
    day: props.first + clamp(Math.floor(((e.clientX - r.left) / r.width) * props.days), 0, props.days - 1),
    minutes: clamp(((e.clientY - r.top) / HOUR) * 60, 0, WHOLE_DAY), bar: e.clientY < head.value!.getBoundingClientRect().bottom,
  };
}
function press(e: PointerEvent, kind: Drag['kind'], entry: Entry | null = null) {
  if (e.button || e.pointerType === 'touch' || anyOpen() || entry?.locked) return; // a first click only closes what is open
  drag = { kind, entry, x: e.clientX, y: e.clientY, at: spot(e), on: false };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', drop, { once: true });
  window.addEventListener('pointercancel', stop, { once: true });
  window.addEventListener('keydown', escape, true);
}
function measure(d: Drag, s: Spot): Ghost {
  const e = d.entry, size = e ? e.to - e.from : 0;
  if (d.kind === 'add' && d.at.bar) return { bar: true, day: Math.min(d.at.day, s.day), last: Math.max(d.at.day, s.day), from: 0, to: 0 };
  if (d.kind === 'add') {
    const from = Math.min(snap(d.at.minutes, Math.floor), snap(s.minutes, Math.floor)), to = Math.max(snap(d.at.minutes, Math.floor) + STEP, snap(s.minutes, Math.ceil));
    return { bar: false, day: d.at.day, last: d.at.day, from, to: Math.min(WHOLE_DAY, to) };
  }
  if (d.kind === 'stretch') return { bar: true, day: e!.day, last: Math.max(e!.day, s.day), from: 0, to: 0 };
  if (d.kind === 'end') return { bar: false, day: e!.day, last: e!.day, from: e!.from, to: Math.max(e!.from + STEP, snap(s.minutes + (s.day - e!.day) * WHOLE_DAY)) };
  if (s.bar) { const day = e!.bar ? e!.day + s.day - d.at.day : s.day; return { bar: true, day, last: day + (e!.when.all_day ? e!.last - e!.day : 0), from: 0, to: 0 }; }
  if (e!.when.all_day) { const from = clamp(snap(s.minutes, Math.floor), 0, WHOLE_DAY - 30); return { bar: false, day: s.day, last: s.day, from, to: from + (e!.task ? lengthOf(e!.task) : settings.value.length) }; }
  const from = snap(e!.from + s.minutes - (d.at.bar ? e!.from : d.at.minutes)), day = e!.day + s.day - d.at.day + Math.floor(from / WHOLE_DAY), start = ((from % WHOLE_DAY) + WHOLE_DAY) % WHOLE_DAY;
  return { bar: false, day, last: day, from: start, to: start + size };
}
function move(e: PointerEvent) {
  if (!drag) return;
  pointer = e;
  if (!drag.on) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.on = true; dragged.value = drag.entry; frame = requestAnimationFrame(roll);
  }
  ghost.value = measure(drag, spot(e));
}
/** Scrolls on while the pointer waits at the upper or lower edge. */
function roll() {
  if (!drag?.on || !pointer || !scroller.value) return;
  const r = scroller.value.getBoundingClientRect(), top = head.value!.getBoundingClientRect().bottom;
  const by = pointer.clientY > r.bottom - 36 ? 9 : pointer.clientY > top && pointer.clientY < top + 28 ? -9 : 0;
  if (by && !(drag.kind === 'add' && drag.at.bar)) { scroller.value.scrollTop += by; ghost.value = measure(drag, spot(pointer)); }
  frame = requestAnimationFrame(roll);
}
function stop() {
  cancelAnimationFrame(frame);
  window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', drop); window.removeEventListener('pointercancel', stop); window.removeEventListener('keydown', escape, true);
  drag = null; pointer = null; ghost.value = null; dragged.value = null;
}
function escape(e: KeyboardEvent) { if (e.key === 'Escape') { e.stopPropagation(); justDragged = true; setTimeout(() => { justDragged = false; }); stop(); } }
function drop() {
  const d = drag, g = ghost.value;
  stop();
  if (!d) return;
  if (!d.on) { if (d.kind === 'add') add(d.at); return; }
  justDragged = true; setTimeout(() => { justDragged = false; }); // the click that follows is part of the drag
  if (!g) return;
  const was = d.entry?.when, own = was && !was.all_day ? was.time_zone : zone;
  const when = g.bar ? whole(g.day, g.last) : timed(g.day, g.from, g.to, own);
  if (!d.entry || !was) draft.value = { when };
  else if (when.start !== was.start || when.end !== was.end || when.all_day !== was.all_day) void moveEntry(d.entry, when);
}
/** A task brought here from beside the calendar. */
useZone({
  over(e, task) {
    const r = scroller.value!.getBoundingClientRect(), inside = e.clientX > r.left + 56 && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom;
    if (!inside) return false;
    const s = spot(e), from = clamp(snap(s.minutes, Math.floor), 0, WHOLE_DAY - STEP);
    ghost.value = { bar: s.bar, day: s.day, last: s.day, from: s.bar ? 0 : from, to: s.bar ? 0 : from + lengthOf(task) };
    return true;
  },
  out() { ghost.value = null; },
  drop(task) { const g = ghost.value; if (g) void planTask(task, g.bar ? whole(g.day) : timed(g.day, g.from, g.to)); },
});
function add(s: Spot) {
  const from = Math.min(snap(s.minutes, Math.floor, 30), WHOLE_DAY - 30);
  draft.value = { when: s.bar ? whole(s.day) : timed(s.day, from, Math.min(WHOLE_DAY, from + settings.value.length)) };
}
/** Fingers scroll, so on a touch screen a tap adds. */
function tap(e: MouseEvent) { if ((e as PointerEvent).pointerType === 'touch' && !anyOpen()) add(spot(e as PointerEvent)); }
function show(e: MouseEvent, { key, item, task }: Entry) { if (!justDragged && key !== DRAFT) detail.value = { key, item, task, el: e.currentTarget as Element }; }

/* ---------- where the page starts ---------- */

function settle() {
  const el = scroller.value;
  if (!el) return;
  const morning = toMinutes(settings.value.day_start), today = todayDay();
  const from = today >= props.first && today < props.first + props.days ? Math.max(0, Math.min(minutesOf(now.value) - 120, WHOLE_DAY)) : morning - 30;
  el.scrollTop = (from / 60) * HOUR;
}
onMounted(() => nextTick(settle));
watch(() => props.days, () => nextTick(settle));
onUnmounted(stop);
</script>
<template>
  <div ref="scroller" class="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" :class="dragged && 'cursor-grabbing'">
    <!-- Day names and whole-day events stay in view while the hours scroll -->
    <div ref="head" class="sticky -top-px z-30 border-b border-outline-gray-2 bg-surface-base pt-px">
      <div v-if="days > 1" class="flex">
        <div class="w-14 shrink-0" />
        <div class="grid flex-1" :style="{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` }">
          <button v-for="d in list" :key="d" type="button" class="group flex h-12 flex-col items-center justify-center gap-0.5 rounded-4 text-sm text-ink-gray-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3 sm:h-10 sm:flex-row sm:gap-1.5 sm:text-base" :aria-label="say(d, { weekday: 'long', day: 'numeric', month: 'long' })" @click="emit('day', d)">
            {{ say(d, { weekday: 'short' }) }}<span class="pl-disc text-base-medium text-ink-gray-8" :class="d === todayDay() ? 'today' : 'group-hover:bg-surface-gray-3'">{{ say(d, { day: 'numeric' }) }}</span>
          </button>
        </div>
      </div>
      <div class="flex">
        <div class="flex w-14 shrink-0 flex-col items-end justify-between pb-1 pe-2 pt-1.5 text-xs text-ink-gray-5">
          All day
          <button v-if="rows > 3" type="button" class="lucide-chevron-down size-4 text-ink-gray-6 transition-transform" :class="unfolded && 'rotate-180'" :aria-label="unfolded ? 'Show fewer' : 'Show all'" @click="unfolded = !unfolded" />
        </div>
        <div class="relative grid flex-1" :style="{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))`, height: `${barHeight}px` }" @pointerdown.self="press($event, 'add')">
          <div v-for="d in list" :key="d" class="relative border-s border-outline-gray-1" @pointerdown.self="press($event, 'add')" @click.self="tap">
            <button v-if="folded.more[d - first]" type="button" class="absolute inset-x-1 bottom-1 rounded-4 text-start text-xs text-ink-gray-6 hover:text-ink-gray-8" @click="unfolded = true">+{{ folded.more[d - first] }} more</button>
          </div>
          <button v-for="b in folded.shown" :key="b.entry.key" type="button" class="pl-event absolute h-[22px] items-center p-0.5 pe-1.5 text-sm-medium" :class="{ 'on-past': !b.begins, 'goes-on': !b.ends, over: b.entry.over, free: b.entry.free, open: isOpen(b.entry), new: b.entry.key === DRAFT, task: b.entry.task, away: dragged?.key === b.entry.key }" :data-key="b.entry.key" :data-draft="b.entry.key === DRAFT ? '' : undefined" :aria-label="label(b.entry)"
            :style="{ '--hex': b.entry.hex, top: `${b.lane * LANE + 4}px`, insetInlineStart: `calc(${(b.first / days) * 100}% + 2px)`, width: `calc(${((b.last - b.first + 1) / days) * 100}% - 6px)` }" @pointerdown="press($event, 'move', b.entry)" @click="show($event, b.entry)">
            <TaskCheck v-if="b.entry.task" :task="b.entry.task" inner /><span class="truncate">{{ b.entry.title }}</span>
            <span v-if="b.ends && !b.entry.locked && b.entry.item?.all_day" class="absolute inset-y-0 end-0 w-2 cursor-ew-resize" @pointerdown.stop="press($event, 'stretch', b.entry)" />
          </button>
          <div v-if="ghost?.bar" class="pointer-events-none absolute bottom-1 z-10 h-[22px] rounded-4 border border-dashed border-outline-gray-5 bg-surface-gray-3 opacity-90" :style="{ insetInlineStart: `calc(${((ghost.day - first) / days) * 100}% + 2px)`, width: `calc(${((ghost.last - ghost.day + 1) / days) * 100}% - 6px)` }" />
        </div>
      </div>
    </div>

    <div class="flex" :style="{ height: `${24 * HOUR}px` }">
      <div class="relative w-14 shrink-0" aria-hidden="true"><span v-for="h in 23" :key="h" class="absolute end-2 -translate-y-1/2 text-xs tabular-nums text-ink-gray-5" :style="{ top: `${h * HOUR}px` }">{{ clock(h * 60) }}</span></div>
      <div ref="columns" class="relative grid min-w-0 flex-1" :style="{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` }">
        <div class="pointer-events-none absolute inset-x-0 top-0 bg-surface-gray-1" :style="{ height: `${(toMinutes(settings.day_start) / 60) * HOUR}px` }" />
        <div class="pointer-events-none absolute inset-x-0 bottom-0 bg-surface-gray-1" :style="{ top: `${(toMinutes(settings.day_end) / 60) * HOUR}px` }" />
        <div v-for="h in 23" :key="h" class="pointer-events-none absolute inset-x-0 h-px bg-surface-gray-3" :style="{ top: `${h * HOUR}px` }" />
        <div v-for="c in byDay" :key="c.day" class="relative border-s border-outline-gray-1" @pointerdown.self="press($event, 'add')" @click.self="tap">
          <button v-for="b in c.blocks" :key="b.entry.key" type="button" class="pl-event lap absolute p-0.5 pe-1" :class="{ over: b.entry.over, free: b.entry.free, open: isOpen(b.entry), new: b.entry.key === DRAFT, task: b.entry.task, away: dragged?.key === b.entry.key, 'rounded-t-none': !b.begins, 'rounded-b-none': !b.ends }" :style="place(b)" :data-key="b.entry.key" :data-draft="b.entry.key === DRAFT ? '' : undefined" :aria-label="label(b.entry)" @pointerdown="press($event, 'move', b.entry)" @click="show($event, b.entry)">
            <TaskCheck v-if="b.entry.task" :task="b.entry.task" inner :class="lines(b) > 1 && 'mt-0.5 !self-start'" />
            <span class="min-w-0 flex-1 overflow-hidden" :class="lines(b) === 1 && 'flex items-baseline gap-1.5'">
              <span class="text-sm-medium !leading-4" :class="lines(b) > 2 ? 'line-clamp-2 break-words' : 'block truncate'">{{ b.entry.title }}</span>
              <span v-if="lines(b) > 1" class="block truncate text-xs leading-4 text-ink-gray-6">{{ clockRange(b.entry.from, b.entry.to) }}</span>
              <span v-else class="pl-time shrink-0 text-xs leading-4 text-ink-gray-6"><span class="short">{{ shortClock(b.entry.from) }}</span><span class="long">{{ clock(b.entry.from) }}</span></span>
              <span v-if="lines(b) > 3 && b.entry.item?.location" class="block truncate text-xs leading-4 text-ink-gray-6">{{ b.entry.item.location }}</span>
            </span>
            <span v-if="b.ends && !b.entry.locked" class="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize" @pointerdown.stop="press($event, 'end', b.entry)" />
          </button>
          <div v-if="ghost && !ghost.bar && (ghost.day === c.day || (ghost.to > WHOLE_DAY && ghost.day + 1 === c.day))" class="pl-event new pointer-events-none absolute inset-x-0 z-20 me-2 p-0.5 shadow-lg" :style="{ '--hex': dragged?.hex ?? '#257de0', top: `${ghost.day === c.day ? (ghost.from / 60) * HOUR : 0}px`, height: `${(Math.min(WHOLE_DAY, ghost.day === c.day ? ghost.to - ghost.from : ghost.to - WHOLE_DAY) / 60) * HOUR - 2}px` }">
            <span class="min-w-0 pt-0.5"><span class="block truncate text-sm-medium leading-4">{{ dragged?.title ?? 'New event' }}</span><span class="block truncate text-xs leading-4 text-ink-gray-7">{{ clockRange(ghost.from, ghost.to) }}</span></span>
          </div>
          <div v-if="nowLine.day === c.day" class="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-surface-red-6" :style="{ top: `${nowLine.top}px` }"><span class="absolute -start-1 -top-[3px] size-2 rounded-full bg-surface-red-6" /></div>
        </div>
      </div>
    </div>
  </div>
</template>
