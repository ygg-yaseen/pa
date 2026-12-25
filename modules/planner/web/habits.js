import { toast } from 'frappe-ui';
import { onUnmounted } from 'vue';
import { put, useGet } from '#base/api.js';
import { base } from './basics.js';
import { dateOf, say, todayDay, weekday } from './dates.js';
import { onNews } from './live.js';
import { settings } from './meta.js';

/*
 * A habit: { id, name, color, days, times, remind_at, done, streak, best }
 * On certain weekdays (days; 0 is Sunday), or so many times a week on any days. done: on which of the days asked for. streak: days or weeks in a row.
 */
export const isDue = (h, day) => h.days === null || h.days.includes(weekday(day));

export function useHabits(range) {
  const { data, error, reload } = useGet(() => { const { from, to } = range(); return `${base}/habits?from=${dateOf(from)}&to=${dateOf(to)}&today=${dateOf(todayDay())}`; });
  onUnmounted(onNews((m) => { if (m.habits) void reload(); }));
  /** Shows at once; the streak follows when the server has counted. */
  async function toggle(h, day) {
    const done = !h.done.includes(day);
    h.done = done ? [...h.done, day] : h.done.filter((d) => d !== day);
    try { await put(`${base}/habits/${h.id}/days/${dateOf(day)}`, { done }); } catch (e) { toast.error(e.message); void reload(); }
  }
  return { data, error, reload, toggle };
}

const SUNDAY = 3; // 4 January 1970
export function oftenText({ days, times }) {
  if (days === null) return times === 1 ? 'Once a week' : times === 2 ? 'Twice a week' : `${times} times a week`;
  if (days.length === 7) return 'Every day';
  const all = days.join();
  if (all === '1,2,3,4,5') return 'Monday to Friday';
  return days.toSorted((a, b) => ((a - settings.value.week_start + 7) % 7) - ((b - settings.value.week_start + 7) % 7)).map((d) => say(SUNDAY + d, { weekday: days.length === 1 ? 'long' : 'short' })).join(', ');
}
export const streakText = (h, n = h.streak) => `${n} ${h.days === null ? 'week' : h.days.length === 7 ? 'day' : 'time'}${n === 1 ? '' : 's'}`;
