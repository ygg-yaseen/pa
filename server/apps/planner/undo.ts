import type { Pool, PoolClient } from 'pg';
import { token } from '../../crypto.ts';
import { transaction } from '../../db.ts';
import { HttpError } from '../../http.ts';

/** A change can be taken back for a short while. What that needs is kept in memory only. */
export const UNDO_SECONDS = 30;
type Undo = { db: Pool; back: () => Promise<void>; expires: number };
const undos = new Map<string, Undo>();

/** What belongs together: an event with its changed occurrences, a task with its steps. */
const kinds = {
  event: { table: 'pl_event', link: 'series_id', columns: 'calendar_id, origin, cancelled, title, notes, location, all_day, starts, ends, time_zone, rule, dates, over_at, color, busy, reminders, deleted_at' },
  task: { table: 'pl_task', link: 'parent_id', columns: 'list_id, parent_id, title, notes, due, due_time, minutes, priority, rule, reminders, done_at, position, deleted_at' },
};

/** Runs a change to records that are there already. `run` returns the ids of whatever it added. */
export async function undoable(db: Pool, kind: keyof typeof kinds, ids: number[], run: (c: PoolClient) => Promise<number[]>) {
  const { table, link, columns } = kinds[kind];
  /** Changes whenever somebody touches one of these records again. */
  const stateOf = async (c: PoolClient, all: number[]) =>
    (await c.query(`select string_agg(id || ':' || version, ',' order by id) s from ${table} where id = any($1) or ${link} = any($1)`, [all])).rows[0].s as string;

  const made = await transaction(db, async (c) => {
    const before: { id: number; was: object }[] = (await c.query(`select id, to_jsonb(t) was from ${table} t where (id = any($1) or ${link} = any($1)) and deleted_at is null for update`, [ids])).rows;
    const created = await run(c);
    return { before, created, after: await stateOf(c, [...before.map((r) => r.id), ...created]) };
  });
  const back = () => transaction(db, async (c) => {
    const old = made.before.map((r) => r.id);
    if (await stateOf(c, [...old, ...made.created]) !== made.after) throw new HttpError(409, 'This has changed since, so it cannot be undone');
    await c.query(`update ${table} set deleted_at=now(), version=version+1, changed_at=now() where id = any($1) or ${link} = any($1)`, [made.created]);
    // Take the planned starts out of the way first: two of them may have changed places.
    if (kind === 'event') await c.query(`update pl_event set origin='moving ' || id where id = any($1) and series_id is not null`, [old]);
    for (const r of made.before) await c.query(`update ${table} set (${columns}) = (select ${columns} from jsonb_populate_record(null::${table}, $2)), version=version+1, changed_at=now() where id=$1`, [r.id, JSON.stringify(r.was)]);
  });
  for (const [k, u] of undos) if (u.expires < Date.now()) undos.delete(k);
  const undo = token(16);
  undos.set(undo, { db, back, expires: Date.now() + UNDO_SECONDS * 1000 });
  return { undo, id: ids[0] ?? made.created[0] };
}

export async function takeBack(db: Pool, key: string) {
  const u = undos.get(key);
  if (!u || u.db !== db || u.expires < Date.now()) throw new HttpError(410, 'It is too late to undo this');
  undos.delete(key);
  await u.back();
}

/** Empties the bin, once nothing in it can be undone any more. */
export async function sweep(db: Pool) {
  const old = `deleted_at < now() - ${UNDO_SECONDS * 2} * interval '1 second'`;
  await db.query(`delete from pl_event where ${old} and (google_id is null or sent = version)`); // Google has to hear of it first
  await db.query(`delete from pl_task where ${old}`);
}
