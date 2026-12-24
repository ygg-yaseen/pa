import { type Request, Router } from 'express';
import { z } from 'zod';
import { DAY, dayOf } from '../../../shared/days.ts';
import { parseRule } from '../../../shared/repeat.ts';
import { HttpError } from '../../http.ts';
import { googleRouter, keepOne } from './google-routes.ts';
import { between, changeEvent, createEvent, mayWrite, removeEvent, search } from './events.ts';
import { habitRouter } from './habits.ts';
import { listen, tell } from './live.ts';
import { noteRouter, searchNotes } from './notes.ts';
import { daysOf, others } from './others.ts';
import { reminders } from './reminders.ts';
import type { When } from './series.ts';
import { readSettings, writeSettings } from './settings.ts';
import { taskRouter } from './task-routes.ts';
import { lists, searchTasks } from './tasks.ts';
import { sweep, takeBack } from './undo.ts';
import { isZone } from './zone.ts';

export const router = Router();
router.use(taskRouter, habitRouter, noteRouter, googleRouter);

const text = (max: number) => z.string().trim().max(max, 'That text is too long').nullable().transform((v) => v || null);
const zone = z.string().max(64).refine(isZone, 'Unknown time zone');
const date = z.iso.date('Enter a valid date'), moment = z.iso.datetime({ offset: true, error: 'Enter a valid time' });
const when = z.union([
  z.object({ all_day: z.literal(true), start: date, end: date, time_zone: zone }).strict(),
  z.object({ all_day: z.literal(false), start: moment, end: moment, time_zone: zone }).strict(),
], 'Enter a valid date and time').transform((w): When => (w.all_day
  ? { allDay: true, start: dayOf(w.start) * DAY, end: (dayOf(w.end) + 1) * DAY, zone: w.time_zone }
  : { allDay: false, start: Date.parse(w.start), end: Date.parse(w.end), zone: w.time_zone }))
  .refine((w) => w.end >= w.start && (!w.allDay || w.end > w.start), 'The end must be after the start')
  .refine((w) => w.end - w.start <= 366 * DAY, 'An event can last a year at most');

const eventBody = z.object({
  calendar_id: z.number('Choose a calendar').int().positive(),
  title: z.string().trim().max(500, 'That title is too long'),
  notes: text(8000), location: text(1000),
  when,
  rule: z.string().max(500).nullable().refine((r) => r === null || parseRule(r) !== null, 'PA cannot follow this repeat'),
  color: z.number().int().min(1).max(11).nullable(),
  busy: z.boolean(),
  reminders: z.array(z.number().int().min(0).max(40_320)).max(5, 'Five reminders at most').nullable(),
}).strict();
const newEvent = eventBody.partial().required({ calendar_id: true, title: true, when: true });

const occurrence = z.object({ origin: z.string().regex(/^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\dZ)?$/).nullish().transform((v) => v ?? null), scope: z.enum(['one', 'following', 'all']).default('all') });
const ref = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(404, 'Not found');
  return n;
};
const calendarBody = z.object({
  name: z.string().trim().min(1, 'Give the calendar a name').max(100),
  color: z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Choose a colour'),
  visible: z.boolean(),
  reminders: z.array(z.number().int().min(0).max(40_320)).max(5),
}).strict();

/* ---------- everything the screens share ---------- */

router.get('/meta', async (req, res) => {
  const [calendars, settings, own, google, more] = await Promise.all([
    req.db.query('select id, name, color, visible, writable, reminders, google_id from pl_calendar order by writable desc, id'),
    readSettings(req.db), lists(req.db), req.db.query('select email, problem, message from pl_google where refresh is not null'), others(req.db),
  ]);
  const usable = calendars.rows.filter((c) => c.writable);
  const chosen = usable.find((c) => c.id === settings.default_calendar) ?? usable[0];
  res.json({ calendars: calendars.rows, lists: own, others: more.map((a) => ({ id: a.id, name: a.name, days: a.days!.name })), google: google.rows[0] ?? null, settings: { ...settings, default_calendar: chosen?.id ?? null } });
});
router.patch('/settings', async (req, res) => {
  await writeSettings(req.db, req.body);
  tell(req.db, { meta: true });
  res.json({ ok: true });
});

/** What to be reminded of next, for the Mac to say it even when PA is closed. */
router.get('/reminders', async (req, res) => { res.json(await reminders(req.db, z.object({ zone }).parse(req.query).zone)); });
/** Stays open and says when to load again, so changes made elsewhere show up by themselves. */
router.get('/stream', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
  res.flushHeaders();
  const stop = listen(req.db, (message) => res.write(`data: ${JSON.stringify(message)}\n\n`));
  const beat = setInterval(() => res.write(':\n\n'), 25_000);
  res.on('close', () => { stop(); clearInterval(beat); });
});

/* ---------- calendars ---------- */

router.post('/calendars', async (req, res) => {
  const b = calendarBody.pick({ name: true, color: true }).parse(req.body);
  const { rows } = await req.db.query('insert into pl_calendar(name,color) values ($1,$2) returning id', [b.name, b.color]);
  tell(req.db, { meta: true });
  res.status(201).json(rows[0]);
});
router.patch('/calendars/:id', async (req, res) => {
  const values = Object.entries(calendarBody.partial().parse(req.body));
  if (!values.length) throw new HttpError(400, 'Nothing to change');
  const { rowCount } = await req.db.query(`update pl_calendar set ${values.map(([k], i) => `${k}=$${i + 2}`).join(', ')} where id=$1`, [ref(req), ...values.map(([, v]) => v)]);
  if (!rowCount) throw new HttpError(404, 'That calendar no longer exists');
  tell(req.db, { meta: true });
  res.json({ ok: true });
});
router.delete('/calendars/:id', async (req, res) => {
  const { rows: [cal] } = await req.db.query('select google_id from pl_calendar where id=$1', [ref(req)]);
  if (!cal) throw new HttpError(404, 'That calendar no longer exists');
  if (cal.google_id) throw new HttpError(409, 'This calendar belongs to Google. You can hide it in PA, or delete it in Google Calendar.');
  await keepOne(req.db, ref(req));
  await req.db.query('delete from pl_calendar where id=$1', [ref(req)]);
  tell(req.db, { meta: true, events: true });
  res.json({ ok: true });
});

/** Everything in a calendar that is only in PA goes to another one, such as one of Google's. */
router.post('/calendars/:id/move', async (req, res) => {
  const { to } = z.object({ to: z.number('Choose a calendar').int().positive() }).strict().parse(req.body);
  await mayWrite(req.db, to);
  const { rows: [from] } = await req.db.query('select google_id from pl_calendar where id=$1', [ref(req)]);
  if (!from) throw new HttpError(404, 'That calendar no longer exists');
  if (from.google_id) throw new HttpError(409, 'The events of a Google calendar stay in Google');
  const { rowCount } = await req.db.query('update pl_event set calendar_id=$2, version=version+1, changed_at=now() where calendar_id=$1 and deleted_at is null', [ref(req), to]);
  tell(req.db, { events: true });
  res.json({ moved: rowCount });
});

/* ---------- events ---------- */

router.get('/events', async (req, res) => {
  const q = z.object({ from: date, to: date, zone }).parse(req.query);
  const days = dayOf(q.to) - dayOf(q.from);
  if (days < 0 || days > 400) throw new HttpError(400, 'Choose a shorter time');
  res.json(await between(req.db, q.from, q.to, q.zone));
});
/** What PA's other apps have, such as card payments that are due. */
router.get('/days', async (req, res) => {
  const { from, to } = z.object({ from: date.optional(), to: date }).parse(req.query);
  res.json(await daysOf(req.db, from ?? null, to));
});
router.get('/search', async (req, res) => {
  const { q } = z.object({ q: z.string().trim().min(1).max(100) }).parse(req.query);
  const [events, tasks, notes] = await Promise.all([search(req.db, q), searchTasks(req.db, q), searchNotes(req.db, q)]);
  res.json({ events, tasks, notes });
});
router.post('/events', async (req, res) => {
  const b = { notes: null, location: null, rule: null, color: null, busy: true, reminders: null, ...newEvent.parse(req.body) };
  const done = await createEvent(req.db, b);
  tell(req.db, { events: true });
  res.status(201).json(done);
});
router.patch('/events/:id', async (req, res) => {
  const { origin, scope, ...body } = req.body ?? {};
  const o = occurrence.parse({ origin, scope });
  const done = await changeEvent(req.db, ref(req), o.origin, o.scope, eventBody.partial().parse(body));
  tell(req.db, { events: true });
  res.json(done);
});
router.delete('/events/:id', async (req, res) => {
  const o = occurrence.parse(req.query);
  const done = await removeEvent(req.db, ref(req), o.origin, o.scope);
  tell(req.db, { events: true });
  await sweep(req.db);
  res.json(done);
});
router.post('/undo', async (req, res) => {
  await takeBack(req.db, z.object({ undo: z.string() }).parse(req.body).undo);
  tell(req.db, { meta: true, events: true });
  res.json({ ok: true });
});
