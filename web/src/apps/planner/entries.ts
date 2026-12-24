import { computed, watch } from 'vue';
import { useGet } from '../../api.ts';
import { dateOf, now, spanOf, todayDay, WHOLE_DAY, zone } from './dates.ts';
import type { Span } from './layout.ts';
import { calendarOf, changes, hexOf, listOf, settings } from './meta.ts';
import { isDone, planTask, taskKey, useTasks, whenOf } from './tasks.ts';
import { base, type Item, type TopTask, type When } from './types.ts';
import { draft, itemKey, moveEvent, moving } from './ui.ts';

/** An event or a task ready to be drawn. `bar`: it covers whole days, or a day and more. `over`: gone by, or done. */
export type Entry = Span & { title: string; hex: string; locked: boolean; over: boolean; free: boolean; when: When; item: Item | null; task: TopTask | null };

export function entryOf(item: Item): Entry {
  const when = moving.value?.key === itemKey(item) ? moving.value.when : item;
  const s = spanOf(when), bar = when.all_day || s.to - s.from >= WHOLE_DAY;
  const ends = when.all_day ? new Date(`${when.end}T23:59:59`) : new Date(when.end);
  return { key: itemKey(item), ...s, bar, title: item.title || '(No title)', hex: hexOf(item), locked: !calendarOf(item.calendar_id)?.writable || Boolean(item.google?.locked), over: ends < now.value, free: !item.busy, when, item, task: null };
}
export function taskEntry(task: TopTask): Entry {
  const key = taskKey(task), when = moving.value?.key === key ? moving.value.when : whenOf(task);
  return { key, ...spanOf(when), bar: when.all_day, title: task.title, hex: listOf(task.list_id)?.color ?? '#8a8a8a', locked: false, over: isDone(task), low: isDone(task), free: false, when, item: null, task };
}
/** The new event somebody is about to add. */
export const DRAFT = 'draft';
export const draftEntry = computed<Entry | null>(() => {
  const d = draft.value;
  if (!d) return null;
  const s = spanOf(d.when);
  return { key: DRAFT, ...s, bar: d.when.all_day || s.to - s.from >= WHOLE_DAY, title: d.title || 'New event', hex: calendarOf(d.calendar_id ?? settings.value.default_calendar ?? 0)?.color ?? '#8a8a8a', locked: true, over: false, free: false, when: d.when, item: null, task: null };
});
export const moveEntry = (e: Entry, when: When) => (e.item ? moveEvent(e.item, when) : e.task ? planTask(e.task, when) : undefined);
/** For screen readers, and wherever a name has to say what it is. */
export const isLateTask = (e: Entry) => Boolean(e.task && !e.over && e.day < todayDay());

/** What happens and what is due on some days, loaded again whenever something changes. */
export function useEntries(range: () => { from: number; to: number }) {
  const days = () => { const { from, to } = range(); return `from=${dateOf(from)}&to=${dateOf(to)}`; };
  const { data, error, reload } = useGet<Item[]>(() => `${base}/events?${days()}&zone=${encodeURIComponent(zone)}`);
  const { tasks } = useTasks(days);
  watch(changes, reload);
  watch(data, () => { if (!moving.value?.key.startsWith('task/')) moving.value = null; });
  const items = computed(() => (data.value ?? []).filter((i) => calendarOf(i.calendar_id)?.visible));
  const entries = computed<Entry[]>(() => [...items.value.map(entryOf), ...(settings.value.show_tasks ? tasks.value.map(taskEntry) : [])]);
  return { data, items, tasks, entries, error, reload };
}
