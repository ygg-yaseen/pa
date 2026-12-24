import type { Pool, PoolClient } from 'pg';
import { nextDue, pinRule } from '../../../shared/repeat.ts';
import { HttpError } from '../../http.ts';
import { undoable } from './undo.ts';

export type TaskInput = {
  list_id: number; parent_id: number | null; title: string; notes: string | null;
  due: string | null; due_time: string | null; minutes: number | null; priority: number; rule: string | null; reminders: number[] | null;
};
/** The steps of a task as they should be. Those without an id are new. */
export type StepInput = { id?: number; title: string; done: boolean };
export type Task = TaskInput & { id: number; done_at: Date | null; position: number };
const COLUMNS = `t.id, t.list_id, t.parent_id, t.title, t.notes, t.due, to_char(t.due_time, 'HH24:MI') due_time, t.minutes, t.priority, t.rule, t.reminders, t.done_at, t.position`;

/* ---------- reading ---------- */

/** Tasks as `which` chooses and orders them, each followed by its steps. */
const read = async (db: Pool, which: string, params: unknown[]): Promise<Task[]> => (await db.query(
  `with top as (select id, row_number() over () n from (select id from pl_task t where deleted_at is null and parent_id is null and ${which}) chosen)
   select ${COLUMNS} from pl_task t join top on top.id = coalesce(t.parent_id, t.id) where t.deleted_at is null
   order by top.n, t.parent_id is not null, t.position, t.id`, params)).rows;

/** open: everything still to do. from, to: whatever is due then. since: what was finished from then on. */
export async function tasks(db: Pool, q: { open?: boolean; from?: string; to?: string; since?: string }): Promise<Task[]> {
  const params: unknown[] = [], wants: string[] = [], bind = (v: unknown) => `$${params.push(v)}`;
  if (q.open) wants.push('done_at is null');
  if (q.from && q.to) wants.push(`due between ${bind(q.from)} and ${bind(q.to)}`);
  if (q.since) wants.push(`done_at >= ${bind(q.since)}`);
  return read(db, `(${wants.join(' or ') || 'false'}) order by position, id`, params);
}
/** Finished tasks, latest first. */
export const finished = (db: Pool, list: number | null, limit: number) =>
  read(db, 'done_at is not null and ($1::int is null or list_id=$1) order by done_at desc, id desc limit $2', [list, limit]);
export const lists = async (db: Pool) =>
  (await db.query(`select l.id, l.name, l.color, count(t.id)::int open from pl_list l left join pl_task t on t.list_id=l.id and t.deleted_at is null and t.done_at is null and t.parent_id is null group by l.id order by l.id`)).rows;
/** Tasks with these words, also in their steps: what is still to do first. */
export function searchTasks(db: Pool, words: string, limit = 30): Promise<Task[]> {
  const like = words.split(/\s+/).map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  return read(db, `concat_ws(' ', title, notes, (select string_agg(s.title, ' ') from pl_task s where s.parent_id=t.id and s.deleted_at is null)) ilike all($1)
    order by done_at is not null, done_at desc, due nulls last, id limit $2`, [like, limit]);
}

/* ---------- writing ---------- */

const one = async (c: PoolClient, id: number): Promise<Task> => {
  const { rows } = await c.query(`select ${COLUMNS} from pl_task t where id=$1 and deleted_at is null for update`, [id]);
  if (!rows[0]) throw new HttpError(404, 'This task no longer exists');
  return rows[0];
};
const stepsOf = async (c: PoolClient, id: number): Promise<Task[]> => (await c.query(`select ${COLUMNS} from pl_task t where parent_id=$1 and deleted_at is null order by position, id`, [id])).rows;
async function insert(c: PoolClient, row: Record<string, unknown>): Promise<number> {
  const keys = Object.keys(row);
  return (await c.query(`insert into pl_task(${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(row))).rows[0].id;
}
async function save(c: PoolClient, id: number, values: Record<string, unknown>) {
  const keys = Object.keys(values);
  await c.query(`update pl_task set ${[...keys.map((k, i) => `${k}=$${i + 2}`), 'version=version+1', 'changed_at=now()'].join(', ')} where id=$1`, [id, ...Object.values(values)]);
}
/** Without a day there is no time and nothing to repeat. */
const tidy = <T extends Pick<TaskInput, 'due' | 'due_time' | 'rule'>>(t: T): T =>
  (t.due === null ? { ...t, due_time: null, rule: null } : { ...t, rule: t.rule && pinRule(t.rule, t.due) });
async function mustHave(c: PoolClient, list: number) {
  if (!(await c.query('select 1 from pl_list where id=$1', [list])).rowCount) throw new HttpError(404, 'That list no longer exists');
}

/** Makes the steps of a task what they should be, and returns the ids of the new ones. */
async function setSteps(c: PoolClient, id: number, list: number, wanted: StepInput[]): Promise<number[]> {
  const have = await stepsOf(c, id), made: number[] = [];
  for (const s of have) if (!wanted.some((w) => w.id === s.id)) await save(c, s.id, { deleted_at: new Date() });
  for (const [position, { id: old, title, done }] of wanted.entries()) {
    const was = have.find((s) => s.id === old), done_at = done ? was?.done_at ?? new Date() : null;
    if (was) await save(c, was.id, { title, position, done_at });
    else made.push(await insert(c, { list_id: list, parent_id: id, title, position, done_at }));
  }
  return made;
}

export const createTask = (db: Pool, input: TaskInput & { steps?: StepInput[] }) => undoable(db, 'task', [], async (c) => {
  const { steps = [], ...rest } = input;
  if (rest.parent_id !== null) {
    const parent = await one(c, rest.parent_id);
    if (parent.parent_id !== null || steps.length) throw new HttpError(400, 'A step cannot have steps of its own');
    rest.list_id = parent.list_id;
  }
  await mustHave(c, rest.list_id);
  const { rows: [{ position }] } = await c.query('select coalesce(max(position), 0) + 1 as position from pl_task where parent_id is not distinct from $1 and deleted_at is null', [rest.parent_id]);
  const id = await insert(c, { ...tidy(rest), position });
  await setSteps(c, id, rest.list_id, steps);
  return [id];
});

export const changeTask = (db: Pool, id: number, { steps, ...input }: Partial<TaskInput> & { steps?: StepInput[] }) => undoable(db, 'task', [id], async (c) => {
  const was = await one(c, id), list = input.list_id ?? was.list_id;
  if (list !== was.list_id) {
    await mustHave(c, list);
    for (const s of await stepsOf(c, id)) await save(c, s.id, { list_id: list });
  }
  const { due, due_time, rule } = tidy({ ...was, ...input });
  await save(c, id, { ...input, due, due_time, rule });
  return steps ? setSteps(c, id, list, steps) : [];
});

/** Several tasks to one day. Those that are gone or done by now are left out. */
export const moveTasks = (db: Pool, ids: number[], due: string) => undoable(db, 'task', ids, async (c) => {
  const { rows } = await c.query('select id from pl_task where id = any($1) and deleted_at is null and done_at is null', [ids]);
  for (const r of rows) await save(c, r.id, { due });
  return [];
});

/** Ticking off a task finishes its steps too, and adds the next one if it repeats. `next` is the day of that one. */
export async function finishTask(db: Pool, id: number, done: boolean, today: string) {
  let next: { due: string; rule: string } | null = null;
  const change = await undoable(db, 'task', [id], async (c) => {
    const t = await one(c, id);
    if (done === Boolean(t.done_at)) return [];
    const own = await stepsOf(c, id);
    if (!done) {
      // Only the steps that were finished together with it come back.
      for (const s of own) if (s.done_at?.getTime() === t.done_at!.getTime()) await save(c, s.id, { done_at: null });
      await save(c, id, { done_at: null });
      return [];
    }
    const at = new Date();
    await save(c, id, { done_at: at });
    for (const s of own) if (!s.done_at) await save(c, s.id, { done_at: at });
    next = t.rule && t.due ? nextDue(t.rule, t.due, today) : null;
    if (!next) return [];
    const copy = ({ id: _, done_at: __, ...rest }: Task) => rest, made = await insert(c, { ...copy(t), ...next });
    for (const s of own) await insert(c, { ...copy(s), parent_id: made });
    return [made];
  });
  return { ...change, next: next && (next as { due: string }).due };
}

/** Puts a task in a list, before another one or at the end. */
export const placeTask = (db: Pool, id: number, list: number, before: number | null) => undoable(db, 'task', [id], async (c) => {
  await mustHave(c, list);
  const t = await one(c, id);
  const { rows } = await c.query(`select id, position from pl_task where list_id=$1 and deleted_at is null and parent_id is not distinct from $2 and id<>$3 and done_at is null order by position, id`, [list, t.parent_id, id]);
  const at = before === null ? rows.length : rows.findIndex((r) => r.id === before);
  if (at < 0) throw new HttpError(409, 'The list has changed in the meantime');
  const low = rows[at - 1]?.position, high = rows[at]?.position;
  let position = low === undefined ? (high ?? 1) - 1 : high === undefined ? low + 1 : (low + high) / 2;
  if (position === low || position === high) { // no room left between the two: number the list afresh
    for (const [i, r] of rows.entries()) await c.query('update pl_task set position=$2 where id=$1', [r.id, i < at ? i : i + 1]);
    position = at;
  }
  for (const s of list === t.list_id ? [] : await stepsOf(c, id)) await save(c, s.id, { list_id: list });
  await save(c, id, { list_id: list, position });
  return [];
});

export const removeTask = (db: Pool, id: number) => undoable(db, 'task', [id], async (c) => {
  await one(c, id);
  await c.query(`update pl_task set deleted_at=now(), version=version+1, changed_at=now() where (id=$1 or parent_id=$1) and deleted_at is null`, [id]);
  return [];
});
