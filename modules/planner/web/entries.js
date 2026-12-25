import { computed, watch } from 'vue';
import { useGet } from '#base/api.js';
import { base } from './basics.js';
import { clockRange, dateOf, dayOf, dayText, now, spanOf, WHOLE_DAY, whole, zone } from './dates.js';
import { calendarOf, changes, hexOf, listOf, settings } from './meta.js';
import { useAppDays } from './others.js';
import { isDone, planTask, taskKey, useTasks, whenOf } from './tasks.js';
import { detail, draft, itemKey, moveEvent, moving } from './ui.js';

/*
 * An entry is an event, a task, or something from another app, ready to be drawn:
 * { key, day, last, from, to, bar, low, title, hex, locked, todo, over, free, when, item, task, other }
 * day, last: its first and last day. from, to: minutes from the first midnight. bar: it covers whole days, or a day and more.
 * todo: it waits to be done, rather than happens. over: gone by, or done. low: goes below everything else, as a finished task does.
 * item, task or other: what it is made of.
 */
export function entryOf(item) {
  const when = moving.value?.key === itemKey(item) ? moving.value.when : item;
  const s = spanOf(when), bar = when.all_day || s.to - s.from >= WHOLE_DAY;
  const ends = when.all_day ? new Date(`${when.end}T23:59:59`) : new Date(when.end);
  return { key: itemKey(item), ...s, bar, title: item.title || '(No title)', hex: hexOf(item), locked: !calendarOf(item.calendar_id)?.writable || Boolean(item.google?.locked), todo: false, over: ends < now.value, free: !item.busy, when, item, task: null, other: null };
}
function taskEntry(task) {
  const key = taskKey(task), when = moving.value?.key === key ? moving.value.when : whenOf(task);
  return { key, ...spanOf(when), bar: when.all_day, title: task.title, hex: listOf(task.list_id)?.color ?? '#8a8a8a', locked: false, todo: true, over: isDone(task), low: isDone(task), free: false, when, item: null, task, other: null };
}
function otherEntry(other) {
  const when = whole(dayOf(other.day)), done = other.done !== null;
  return { key: `${other.app}/${other.key}`, ...spanOf(when), bar: true, title: `${other.title} · ${other.value}`, hex: other.color, locked: true, todo: true, over: done, low: done, free: false, when, item: null, task: null, other };
}
/** The new event somebody is about to add. */
export const DRAFT = 'draft';
export const draftEntry = computed(() => {
  const d = draft.value;
  if (!d) return null;
  const s = spanOf(d.when);
  return { key: DRAFT, ...s, bar: d.when.all_day || s.to - s.from >= WHOLE_DAY, title: d.title || 'New event', hex: calendarOf(d.calendar_id ?? settings.value.default_calendar ?? 0)?.color ?? '#8a8a8a', locked: true, todo: false, over: false, free: false, when: d.when, item: null, task: null, other: null };
});
export const moveEntry = (e, when) => (e.item ? moveEvent(e.item, when) : e.task ? planTask(e.task, when) : undefined);
/** For screen readers, and wherever a name has to say what it is. */
export const labelOf = (e) => `${!e.todo ? '' : e.over ? 'Done: ' : e.task ? 'Task: ' : 'Due: '}${e.title}, ${e.bar ? '' : `${clockRange(e.from, e.to)}, `}${dayText(e.day)}`;
export const isOpen = (e) => detail.value?.key === e.key;
export const openCard = ({ key, item, task, other }, el) => { detail.value = { key, item, task, other, el }; };

/** What happens and what is due on some days, loaded again whenever something changes. */
export function useEntries(range) {
  const days = () => { const { from, to } = range(); return `from=${dateOf(from)}&to=${dateOf(to)}`; };
  const { data, error, reload } = useGet(() => `${base}/events?${days()}&zone=${encodeURIComponent(zone)}`);
  const { tasks } = useTasks(days), more = useAppDays(days);
  watch(changes, reload);
  watch(data, () => { if (!moving.value?.key.startsWith('task/')) moving.value = null; });
  const items = computed(() => (data.value ?? []).filter((i) => calendarOf(i.calendar_id)?.visible));
  const entries = computed(() => [...items.value.map(entryOf), ...(settings.value.show_tasks ? tasks.value.map(taskEntry) : []), ...more.value.map(otherEntry)]);
  return { data, items, tasks, entries, error, reload };
}
