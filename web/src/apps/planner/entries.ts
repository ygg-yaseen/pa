import { computed } from 'vue';
import { useGet } from '../../api.ts';
import { dateOf, now, spanOf, WHOLE_DAY, zone } from './dates.ts';
import type { Span } from './layout.ts';
import { calendarOf, changes, hexOf, settings } from './meta.ts';
import { base, type Item, type When } from './types.ts';
import { draft, itemKey, moving } from './ui.ts';
import { watch } from 'vue';

/** An event ready to be drawn. `bar`: it covers whole days, or a day and more. */
export type Entry = Span & { title: string; hex: string; locked: boolean; over: boolean; free: boolean; when: When; item: Item | null };

export function entryOf(item: Item): Entry {
  const when = moving.value?.key === itemKey(item) ? moving.value.when : item;
  const s = spanOf(when), bar = when.all_day || s.to - s.from >= WHOLE_DAY;
  const ends = when.all_day ? new Date(`${when.end}T23:59:59`) : new Date(when.end);
  return { key: itemKey(item), ...s, bar, title: item.title || '(No title)', hex: hexOf(item), locked: !calendarOf(item.calendar_id)?.writable, over: ends < now.value, free: !item.busy, when, item };
}
/** The new event somebody is about to add. */
export const draftEntry = computed<Entry | null>(() => {
  const d = draft.value;
  if (!d) return null;
  const s = spanOf(d.when);
  return { key: 'draft', ...s, bar: d.when.all_day || s.to - s.from >= WHOLE_DAY, title: d.title || 'New event', hex: calendarOf(d.calendar_id ?? settings.value.default_calendar ?? 0)?.color ?? '#8a8a8a', locked: true, over: false, free: false, when: d.when, item: null };
});

/** The events of some days, loaded again whenever something changes. */
export function useItems(range: () => { from: number; to: number }) {
  const { data, error, reload } = useGet<Item[]>(() => { const { from, to } = range(); return `${base}/events?from=${dateOf(from)}&to=${dateOf(to)}&zone=${encodeURIComponent(zone)}`; });
  watch(changes, reload);
  watch(data, () => { moving.value = null; });
  const items = computed(() => (data.value ?? []).filter((i) => calendarOf(i.calendar_id)?.visible));
  return { data, items, error, reload };
}
