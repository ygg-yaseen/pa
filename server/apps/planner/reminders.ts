import type { Pool } from 'pg';
import { clockText, rangeText } from '../../../shared/clock.ts';
import { DAY, dateOf, dayOf } from '../../../shared/days.ts';
import { between } from './events.ts';
import { inWeek, isDue, readHabits, weekOf } from './habits.ts';
import { daysOf } from './others.ts';
import { readSettings } from './settings.ts';
import { tasks } from './tasks.ts';
import { instant, wall } from './zone.ts';

/** So many days ahead, and so many reminders at most. macOS keeps 64 for an app. */
const AHEAD = 30, MOST = 60;
/** The earliest a reminder can come before something, in days */
const LEAD = 28;
/** Habits come every day, so only the next days are taken: the rest of the list is for everything else. */
const HABIT_DAYS = 7;
const MINUTE = 60_000;

/** `at`: when to say it. `path`: the page of PA that shows it. `call`: where to join it. */
export type Reminder = { key: string; at: string; title: string; text: string; path: string; call?: string };

const names = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/** What there is to be reminded of from now on, soonest first, for somebody in `zone`. */
export async function reminders(db: Pool, zone: string, now = Date.now()): Promise<Reminder[]> {
  const dayAt = (at: number) => Math.floor(wall(at, zone) / DAY), today = dayAt(now);
  const [{ clock, task_reminder, app_reminder, week_start }, { rows: calendars }, events, open, habits, owed] = await Promise.all([
    readSettings(db), db.query<{ id: number; reminders: number[] }>('select id, reminders from pl_calendar'),
    between(db, dateOf(today), dateOf(today + AHEAD + LEAD), zone), tasks(db, { open: true }), readHabits(db), daysOf(db, null, dateOf(today + AHEAD + LEAD)),
  ]);
  const usual = new Map(calendars.map((c) => [c.id, c.reminders])), found: (Omit<Reminder, 'at'> & { at: number })[] = [];
  /** A day as somebody says it who is reminded at that moment. Nothing when it is the same day. */
  const day = (d: number, at: number) => { const gap = d - dayAt(at); return gap === 0 ? '' : gap === 1 ? 'Tomorrow' : names.format(d * DAY); };
  const say = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

  for (const e of events) {
    if (e.google?.answer === 'declined') continue;
    const first = e.all_day ? dayOf(e.start) : dayAt(Date.parse(e.start)), last = e.all_day ? dayOf(e.end) : dayAt(Date.parse(e.end) - 1);
    const clockOf = (iso: string) => (wall(Date.parse(iso), zone) % DAY) / MINUTE;
    const path = `/planner/calendar?${new URLSearchParams({ date: dateOf(first), event: String(e.event), ...(e.origin ? { origin: e.origin } : {}) })}`;
    const place = e.location && !e.location.includes('://') ? short(e.location.replace(/\s+/g, ' '), 80) : '';
    for (const minutes of new Set(e.reminders ?? (e.all_day ? [] : usual.get(e.calendar_id) ?? []))) {
      const at = e.all_day ? instant(first * DAY - minutes * MINUTE, zone) : Date.parse(e.start) - minutes * MINUTE, on = day(first, at);
      const text = e.all_day ? `${on || 'Today'}${last > first ? ` until ${names.format(last * DAY)}` : ''}`
        : `${on ? `${on}, ` : ''}${last > first ? `from ${clockText(clockOf(e.start), clock)}` : rangeText(clockOf(e.start), clockOf(e.end) || 1440, clock)}`;
      found.push({ key: `event ${e.event} ${e.origin ?? ''} ${minutes}`, at, title: short(e.title || '(No title)', 200), text: say(text[0].toUpperCase() + text.slice(1), place), path, ...(e.google?.call ? { call: e.google.call } : {}) });
    }
  }
  const due = open.filter((t) => t.due !== null && t.parent_id === null);
  for (const t of due) {
    if (!t.due_time) continue;
    const time = instant(dayOf(t.due!) * DAY + minutesOf(t.due_time) * MINUTE, zone);
    for (const minutes of new Set(t.reminders ?? [0])) {
      const at = time - minutes * MINUTE, on = day(dayOf(t.due!), at);
      found.push({ key: `task ${t.id} ${minutes}`, at, title: short(t.title, 200), text: `Due ${on ? `${on === 'Tomorrow' ? 'tomorrow' : on} at` : 'at'} ${clockText(minutesOf(t.due_time), clock)}`, path: `/planner/tasks?task=${t.id}` });
    }
  }
  // Tasks that only have a day are named together, in the morning.
  if (task_reminder) {
    for (const [date, list] of Map.groupBy(due.filter((t) => !t.due_time), (t) => t.due!)) {
      const one = list.length === 1;
      found.push({ key: `day ${date}`, at: instant(dayOf(date) * DAY + minutesOf(task_reminder) * MINUTE, zone), title: one ? short(list[0].title, 200) : `${list.length} tasks for today`, text: one ? 'For today' : short(list.map((t) => t.title).join(', '), 200), path: one ? `/planner/tasks?task=${list[0].id}` : '/planner/today' });
    }
  }
  // Payments and the like are named some days ahead, and once more on the day itself.
  if (app_reminder !== null) {
    for (const { app, key, day: date, title, value, path } of owed) {
      for (const before of new Set([app_reminder, 0])) {
        const due = dayOf(date), at = instant((due - before) * DAY + minutesOf(task_reminder ?? '09:00') * MINUTE, zone);
        found.push({ key: `${app} ${key} ${before}`, at, title: short(title, 200), text: say(value, `due ${before === 0 ? 'today' : before === 1 ? 'tomorrow' : names.format(due * DAY)}`), path });
      }
    }
  }
  for (let d = today; d < today + HABIT_DAYS; d++) {
    const left = habits.filter(({ habit: h, ticks }) => h.remind_at && isDue(h, d) && !ticks.has(d) && (h.times === null || inWeek(ticks, weekOf(d, week_start)) < h.times)).map((x) => x.habit);
    for (const [time, list] of Map.groupBy(left, (h) => h.remind_at!)) {
      const one = list.length === 1;
      found.push({ key: `habits ${dateOf(d)} ${time}`, at: instant(d * DAY + minutesOf(time) * MINUTE, zone), title: one ? list[0].name : `${list.length} habits for today`, text: one ? 'Habit for today' : short(list.map((h) => h.name).join(', '), 200), path: '/planner/today' });
    }
  }
  return found.filter((r) => r.at > now && r.at < now + AHEAD * DAY).sort((a, b) => a.at - b.at).slice(0, MOST).map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
}
