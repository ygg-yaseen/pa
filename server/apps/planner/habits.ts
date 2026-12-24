import { type Request, Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { dayOf, weekday } from '../../../shared/days.ts';
import { HttpError } from '../../http.ts';
import { tell } from './live.ts';
import { readSettings } from './settings.ts';

/** Something to do again and again: on certain weekdays (0 is Sunday), or so many `times` a week on any days. */
export type Habit = { id: number; name: string; color: string; days: number[] | null; times: number | null; remind_at: string | null };

export const isDue = (h: Pick<Habit, 'days'>, day: number) => h.days === null || h.days.includes(weekday(day));
export const weekOf = (day: number, weekStart: number) => day - ((weekday(day) - weekStart + 7) % 7);
export const inWeek = (ticks: Set<number>, first: number) => { let n = 0; for (let d = first; d < first + 7; d++) if (ticks.has(d)) n++; return n; };

/** How many days or weeks in a row went well, now and at best. Today and this week can still be made good, so they never end a streak. */
export function streaks(h: Pick<Habit, 'days' | 'times'>, ticks: Set<number>, today: number, weekStart: number) {
  let streak = 0, best = 0;
  const count = (good: boolean, open: boolean) => { if (good) best = Math.max(best, ++streak); else if (!open) streak = 0; };
  const first = [...ticks].reduce((a, b) => Math.min(a, b), Infinity);
  if (h.times === null) for (let d = first; d <= today; d++) { if (isDue(h, d)) count(ticks.has(d), d === today); }
  else for (let w = weekOf(first, weekStart); w <= today; w += 7) count(inWeek(ticks, w) >= h.times, w + 7 > today);
  return { streak, best };
}

/** Every habit with the days on which it was done. */
export async function readHabits(db: Pool): Promise<{ habit: Habit; ticks: Set<number> }[]> {
  const { rows } = await db.query(`select id, name, color, days, times, to_char(remind_at,'HH24:MI') remind_at,
    array(select day::text from pl_habit_day where habit_id=h.id) ticks from pl_habit h order by id`);
  return rows.map(({ ticks, ...habit }) => ({ habit, ticks: new Set(ticks.map(dayOf)) }));
}

export const habitRouter = Router();
const date = z.iso.date('Enter a valid date');
const body = z.object({
  name: z.string().trim().min(1, 'Give the habit a name').max(100),
  color: z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Choose a colour'),
  days: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one day').max(7).nullable().transform((d) => d && [...new Set(d)].sort()),
  times: z.number().int().min(1).max(7).nullable(),
  remind_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a valid time').nullable(),
}).strict().refine((h) => (h.days === null) !== (h.times === null), 'Choose the days, or how often a week');
const ref = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(404, 'Not found');
  return n;
};
const gone = () => new HttpError(404, 'This habit no longer exists');

habitRouter.get('/habits', async (req, res) => {
  const q = z.object({ from: date, to: date, today: date }).parse(req.query);
  const [{ week_start }, all] = await Promise.all([readSettings(req.db), readHabits(req.db)]);
  const from = dayOf(q.from), to = dayOf(q.to);
  res.json(all.map(({ habit, ticks }) => ({ ...habit, done: [...ticks].filter((d) => d >= from && d <= to).sort((a, b) => a - b), ...streaks(habit, ticks, dayOf(q.today), week_start) })));
});
habitRouter.post('/habits', async (req, res) => {
  const b = body.parse(req.body);
  const { rows } = await req.db.query('insert into pl_habit(name,color,days,times,remind_at) values ($1,$2,$3,$4,$5) returning id', [b.name, b.color, b.days, b.times, b.remind_at]);
  tell(req.db, { habits: true });
  res.status(201).json(rows[0]);
});
habitRouter.put('/habits/:id', async (req, res) => {
  const b = body.parse(req.body);
  const { rowCount } = await req.db.query('update pl_habit set name=$2, color=$3, days=$4, times=$5, remind_at=$6 where id=$1', [ref(req), b.name, b.color, b.days, b.times, b.remind_at]);
  if (!rowCount) throw gone();
  tell(req.db, { habits: true });
  res.json({ ok: true });
});
habitRouter.delete('/habits/:id', async (req, res) => {
  if (!(await req.db.query('delete from pl_habit where id=$1', [ref(req)])).rowCount) throw gone();
  tell(req.db, { habits: true });
  res.json({ ok: true });
});
habitRouter.put('/habits/:id/days/:day', async (req, res) => {
  const day = date.parse(req.params.day), { done } = z.object({ done: z.boolean() }).strict().parse(req.body);
  if (!(await req.db.query('select 1 from pl_habit where id=$1', [ref(req)])).rowCount) throw gone();
  await req.db.query(done ? 'insert into pl_habit_day values ($1,$2) on conflict do nothing' : 'delete from pl_habit_day where habit_id=$1 and day=$2', [ref(req), day]);
  tell(req.db, { habits: true });
  res.json({ ok: true });
});
