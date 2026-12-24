import { ref } from 'vue';
import { DAY, dateOf, dayOf, weekday, ymd } from '../../../../shared/days.ts';
import { settings } from './meta.ts';
import type { When } from './types.ts';

export { dateOf, dayOf, weekday, ymd };
export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const HALF_DAY = 720, WHOLE_DAY = 1440; // minutes

/** Days are numbers here, see shared/days.ts. These read a moment on the clock of this computer. */
export const localDay = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
export const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
export function momentOn(day: number, minutes: number) { const { y, m, d } = ymd(day); return new Date(y, m, d, 0, minutes); }

export const timed = (day: number, from: number, to: number, time_zone = zone): When => ({ all_day: false, start: momentOn(day, from).toISOString(), end: momentOn(day, to).toISOString(), time_zone });
export const whole = (first: number, last = first): When => ({ all_day: true, start: dateOf(first), end: dateOf(last), time_zone: zone });

/** The time now, kept current while the page is open. */
export const now = ref(new Date());
const tick = () => { now.value = new Date(); };
setInterval(tick, 20_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
window.addEventListener('focus', tick);
export const todayDay = () => localDay(now.value);

const two = (n: number) => String(n).padStart(2, '0');
const within = (minutes: number) => ((minutes % WHOLE_DAY) + WHOLE_DAY) % WHOLE_DAY;
export function clock(minutes: number, half = true) {
  const h = Math.floor(within(minutes) / 60), m = within(minutes) % 60;
  if (settings.value.clock === '24') return `${two(h)}:${two(m)}`;
  return `${h % 12 || 12}${m ? `:${two(m)}` : ''}${half ? (h < 12 ? '\u00a0am' : '\u00a0pm') : ''}`; // a time never breaks over two lines
}
/** Where room is short: 7 am, but 9:30 */
export const shortClock = (minutes: number) => clock(minutes, within(minutes) % 60 === 0);
export const time = (d: Date) => clock(minutesOf(d));
/** 3 – 4:30 pm: names the half of the day once when both ends share it. */
export function clockRange(from: number, to: number) {
  const same = Math.floor(from / HALF_DAY) === Math.floor(to / HALF_DAY);
  return from === to ? clock(from) : `${clock(from, !same)}\u00a0–\u2060\u00a0${clock(to)}`;
}
export const toMinutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const toClock = (minutes: number) => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
/** For the time fields, which take a day.js pattern. */
export const clockFormat = () => (settings.value.clock === '24' ? 'HH:mm' : 'h:mm a');

const names = new Map<string, Intl.DateTimeFormat>();
export function say(day: number, o: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(o);
  if (!names.has(key)) names.set(key, new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...o }));
  return names.get(key)!.format(day * DAY);
}
const thisYear = (day: number) => ymd(day).y === ymd(todayDay()).y;
/** Fri, 25 Dec, with the year only when it is another one. */
export const dayText = (day: number, o: Intl.DateTimeFormatOptions = {}) => say(day, { weekday: 'short', day: 'numeric', month: 'short', ...(thisYear(day) ? {} : { year: 'numeric' }), ...o });
export function nearText(day: number) {
  const gap = day - todayDay();
  return gap === 0 ? 'Today' : gap === 1 ? 'Tomorrow' : gap === -1 ? 'Yesterday' : gap > 1 && gap < 7 ? say(day, { weekday: 'long' }) : dayText(day);
}
export const weekBegin = (day: number) => day - ((weekday(day) - settings.value.week_start + 7) % 7);
export const monthBegin = (day: number) => { const { y, m } = ymd(day); return Date.UTC(y, m, 1) / DAY; };
export const addMonth = (day: number, n: number) => {
  const { y, m, d } = ymd(day);
  return Date.UTC(y, m + n, Math.min(d, new Date(Date.UTC(y, m + n + 1, 0)).getUTCDate())) / DAY;
};

/** The first and last day, and minutes from the first midnight, of an event or anything else with a time. */
export function spanOf(w: When) {
  if (w.all_day) return { day: dayOf(w.start), last: dayOf(w.end), from: 0, to: WHOLE_DAY };
  const a = new Date(w.start), b = new Date(w.end), day = localDay(a), from = minutesOf(a);
  return { day, last: Math.max(day, localDay(new Date(b.getTime() - 1))), from, to: (localDay(b) - day) * WHOLE_DAY + minutesOf(b) };
}
/** Fri, 25 Dec · 3 – 4:30 pm */
export function whenText(w: When, o: Intl.DateTimeFormatOptions = {}) {
  const { day, last, from, to } = spanOf(w);
  if (w.all_day) return day === last ? dayText(day, o) : `${dayText(day, o)} – ${dayText(last, o)}`;
  return to - from < WHOLE_DAY ? `${dayText(day, o)} · ${clockRange(from, to)}` : `${dayText(day, o)}, ${clock(from)} – ${dayText(last, o)}, ${clock(to)}`;
}
