import { type Request, Router } from 'express';
import { z } from 'zod';
import { dateOf, DAY } from '../../../shared/days.ts';
import { parseRule } from '../../../shared/repeat.ts';
import { HttpError } from '../../http.ts';
import { tell } from './live.ts';
import { changeTask, createTask, finished, finishTask, moveTasks, placeTask, removeTask, tasks } from './tasks.ts';
import { sweep } from './undo.ts';

export const taskRouter = Router();

const id = z.number().int().positive(), date = z.iso.date('Enter a valid date');
const text = (max: number) => z.string().trim().max(max, 'That text is too long').nullable().transform((v) => v || null);
const title = z.string().trim().min(1, 'What needs doing?').max(1000, 'That title is too long');
const taskBody = z.object({
  list_id: id, parent_id: id.nullable(), title, notes: text(8000),
  due: date.nullable(), due_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a valid time').nullable(),
  minutes: z.number().int().min(5, 'Five minutes at least').max(1440, 'A day at most').nullable(),
  priority: z.number().int().min(0).max(3),
  rule: z.string().max(500).nullable().refine((r) => r === null || parseRule(r) !== null, 'PA cannot follow this repeat'),
  reminders: z.array(z.number().int().min(0).max(40_320)).max(5, 'Five reminders at most').nullable(),
}).strict();
const steps = z.array(z.object({ id: id.optional(), title, done: z.boolean().default(false) }).strict()).max(100, 'A hundred steps at most').optional();
const listBody = z.object({ name: z.string().trim().min(1, 'Give the list a name').max(100), color: z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Choose a colour') }).strict();
const ref = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(404, 'Not found');
  return n;
};
/** Today on this computer's clock, for requests that do not say. */
const here = () => { const d = new Date(); return dateOf(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };
const yes = z.literal('1').transform(() => true).optional();

taskRouter.get('/tasks', async (req, res) => {
  const q = z.object({ open: yes, from: date.optional(), to: date.optional(), since: z.iso.datetime({ offset: true }).optional() }).parse(req.query);
  res.json(await tasks(req.db, q));
});
taskRouter.get('/tasks/finished', async (req, res) => {
  const q = z.object({ list: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(2000).default(50) }).parse(req.query);
  res.json(await finished(req.db, q.list ?? null, q.limit));
});
taskRouter.post('/tasks', async (req, res) => {
  const { steps: own, ...b } = taskBody.partial().required({ title: true }).extend({ steps }).parse(req.body);
  const list_id = b.list_id ?? (await req.db.query('select min(id) id from pl_list')).rows[0].id;
  const done = await createTask(req.db, { parent_id: null, notes: null, due: null, due_time: null, minutes: null, priority: 0, rule: null, reminders: null, ...b, list_id, steps: own });
  tell(req.db, { meta: true, events: true });
  res.status(201).json(done);
});
taskRouter.post('/tasks/move', async (req, res) => {
  const b = z.object({ ids: z.array(id).min(1).max(1000), due: date }).parse(req.body);
  const done = await moveTasks(req.db, b.ids, b.due);
  tell(req.db, { events: true });
  res.json(done);
});
taskRouter.patch('/tasks/:id', async (req, res) => {
  const done = await changeTask(req.db, ref(req), taskBody.omit({ parent_id: true }).partial().extend({ steps }).parse(req.body));
  tell(req.db, { meta: true, events: true });
  res.json(done);
});
taskRouter.post('/tasks/:id/done', async (req, res) => {
  const b = z.object({ done: z.boolean(), today: date.default(here) }).parse(req.body);
  const done = await finishTask(req.db, ref(req), b.done, b.today);
  tell(req.db, { meta: true, events: true });
  res.json(done);
});
taskRouter.post('/tasks/:id/place', async (req, res) => {
  const b = z.object({ list_id: id, before: id.nullable() }).parse(req.body);
  const done = await placeTask(req.db, ref(req), b.list_id, b.before);
  tell(req.db, { meta: true, events: true });
  res.json(done);
});
taskRouter.delete('/tasks/:id', async (req, res) => {
  const done = await removeTask(req.db, ref(req));
  tell(req.db, { meta: true, events: true });
  await sweep(req.db);
  res.json(done);
});

taskRouter.post('/lists', async (req, res) => {
  const b = listBody.parse(req.body);
  const { rows } = await req.db.query('insert into pl_list(name,color) values ($1,$2) returning id', [b.name, b.color]);
  tell(req.db, { meta: true });
  res.status(201).json(rows[0]);
});
taskRouter.patch('/lists/:id', async (req, res) => {
  const values = Object.entries(listBody.partial().parse(req.body));
  if (!values.length) throw new HttpError(400, 'Nothing to change');
  const { rowCount } = await req.db.query(`update pl_list set ${values.map(([k], i) => `${k}=$${i + 2}`).join(', ')} where id=$1`, [ref(req), ...values.map(([, v]) => v)]);
  if (!rowCount) throw new HttpError(404, 'That list no longer exists');
  tell(req.db, { meta: true });
  res.json({ ok: true });
});
taskRouter.delete('/lists/:id', async (req, res) => {
  const { rows } = await req.db.query('select id from pl_list');
  if (rows.every((r) => r.id === ref(req))) throw new HttpError(409, 'Keep at least one list');
  if (!(await req.db.query('delete from pl_list where id=$1', [ref(req)])).rowCount) throw new HttpError(404, 'That list no longer exists');
  tell(req.db, { meta: true, events: true });
  res.json({ ok: true });
});
