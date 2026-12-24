import { toast } from 'frappe-ui';
import { onUnmounted } from 'vue';
import { put, useGet } from '../../api.ts';
import { dateOf, say, todayDay, weekday } from './dates.ts';
import { onNews } from './live.ts';
import { settings } from './meta.ts';
import { base } from './types.ts';

/** On certain weekdays (0 is Sunday), or so many `times` a week on any days. `done`: on which of the days asked for. `streak`: days or weeks in a row. */
export type Habit = { id: number; name: string; color: string; days: number[] | null; times: number | null; remind_at: string | null; done: number[]; streak: number; best: number };

export const isDue = (h: Habit, day: number) => h.days === null || h.days.includes(weekday(day));

export function useHabits(range: () => { from: number; to: number }) {
  const { data, error, reload } = useGet<Habit[]>(() => { const { from, to } = range(); return `${base}/habits?from=${dateOf(from)}&to=${dateOf(to)}&today=${dateOf(todayDay())}`; });
  onUnmounted(onNews((m) => { if (m.habits) void reload(); }));
  /** Shows at once; the streak follows when the server has counted. */
  async function toggle(h: Habit, day: number) {
    const done = !h.done.includes(day);
    h.done = done ? [...h.done, day] : h.done.filter((d) => d !== day);
    try { await put(`${base}/habits/${h.id}/days/${dateOf(day)}`, { done }); } catch (e) { toast.error((e as Error).message); void reload(); }
  }
  return { data, error, reload, toggle };
}

const SUNDAY = 3; // 4 January 1970
export function oftenText({ days, times }: Pick<Habit, 'days' | 'times'>) {
  if (days === null) return times === 1 ? 'Once a week' : times === 2 ? 'Twice a week' : `${times} times a week`;
  if (days.length === 7) return 'Every day';
  const all = days.join();
  if (all === '1,2,3,4,5') return 'Monday to Friday';
  return days.toSorted((a, b) => ((a - settings.value.week_start + 7) % 7) - ((b - settings.value.week_start + 7) % 7)).map((d) => say(SUNDAY + d, { weekday: days.length === 1 ? 'long' : 'short' })).join(', ');
}
export const streakText = (h: Habit, n = h.streak) => `${n} ${h.days === null ? 'week' : h.days.length === 7 ? 'day' : 'time'}${n === 1 ? '' : 's'}`;
