import type { Pool, PoolClient } from 'pg';
import { DAY, dateOf, dayOf } from '../../../shared/days.ts';
import { token } from '../../crypto.ts';
import { transaction } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { align, forReading, forStoring, keyOf, lastEnd, moveSeries, occurrences, repeats, type Series, splitSeries, startOf, type When } from './series.ts';
import { instant } from './zone.ts';

export type Content = { title: string; notes: string | null; location: string | null; color: number | null; busy: boolean; reminders: number[] | null };
export type Input = Content & { calendar_id: number; when: When; rule: string | null };
export type Scope = 'one' | 'following' | 'all';
export type Row = Content & {
  id: number; calendar_id: number; series_id: number | null; origin: string | null; cancelled: boolean;
  all_day: boolean; starts: Date; ends: Date; time_zone: string; rule: string | null; dates: string[]; deleted_at: Date | null; version: number;
};
/** One event as a calendar shows it. A series gives one for every time it happens. */
export type Item = Content & {
  event: number; origin: string | null; calendar_id: number; all_day: boolean;
  /** Dates for all-day events, the last day included; moments in time for the others. */
  start: string; end: string; time_zone: string; rule: string | null; repeats: boolean; changed: boolean;
};

const CONTENT = ['title', 'notes', 'location', 'color', 'busy', 'reminders'] as const;
const contentOf = (r: Row): Content => Object.fromEntries(CONTENT.map((k) => [k, r[k]])) as Content;
export const seriesOf = (r: Row): Series => ({ allDay: r.all_day, start: r.starts.getTime(), end: r.ends.getTime(), zone: r.time_zone, rule: r.rule, dates: r.dates });
const timing = (s: Series) => {
  const over = lastEnd(s);
  return { all_day: s.allDay, starts: new Date(s.start), ends: new Date(s.end), time_zone: s.zone, rule: s.rule, dates: s.dates, over_at: over === null ? null : new Date(over) };
};
const once = (w: When): Series => ({ ...w, rule: null, dates: [] });

/* ---------- reading ---------- */

export function itemOf(r: Row, start: number, end: number, master = r): Item {
  const s = seriesOf(master);
  return {
    event: master.id, origin: repeats(s) ? r.origin ?? keyOf(s.allDay, start) : null, calendar_id: r.calendar_id, ...contentOf(r),
    all_day: r.all_day, start: r.all_day ? dateOf(start / DAY) : new Date(start).toISOString(), end: r.all_day ? dateOf(Math.max(start, end - DAY) / DAY) : new Date(end).toISOString(),
    time_zone: r.time_zone, rule: forReading(s, s.rule), repeats: repeats(s), changed: r !== master,
  };
}
const touches = (start: number, end: number, from: number, to: number) => start < to && (end > from || start >= from);

/** Every occurrence between two moments. All-day events go by `days`, because they have no time zone. */
function expand(masters: Row[], changed: Row[], times: [number, number], days: [number, number]): Item[] {
  const kids = Map.groupBy(changed, (k) => k.series_id);
  const inside = (r: Row, start: number, end: number) => touches(start, end, ...(r.all_day ? days : times));
  return masters.flatMap((m) => {
    const s = seriesOf(m), length = s.end - s.start;
    if (!repeats(s)) return inside(m, s.start, s.end) ? [itemOf(m, s.start, s.end)] : [];
    const own = kids.get(m.id) ?? [], taken = new Set(own.map((k) => k.origin));
    return [
      ...occurrences(s, ...(s.allDay ? days : times)).filter((at) => !taken.has(keyOf(s.allDay, at))).map((at) => itemOf(m, at, at + length)),
      ...own.filter((k) => !k.cancelled && inside(k, +k.starts, +k.ends)).map((k) => itemOf(k, +k.starts, +k.ends, m)),
    ];
  });
}
const changedOf = async (db: Pool | PoolClient, ids: number[]) =>
  (ids.length ? (await db.query<Row>('select * from pl_event where series_id = any($1) and deleted_at is null', [ids])).rows : []);
const byStart = (a: Item, b: Item) => Date.parse(a.start) - Date.parse(b.start) || Date.parse(b.end) - Date.parse(a.end) || a.event - b.event;

/** Everything that happens on these days, both included, for a reader in `zone`. */
export async function between(db: Pool, from: string, to: string, zone: string): Promise<Item[]> {
  const days: [number, number] = [dayOf(from) * DAY, (dayOf(to) + 1) * DAY];
  const { rows } = await db.query<Row>(
    `select * from pl_event where series_id is null and deleted_at is null and ((starts < $2 and (over_at is null or over_at >= $1))
       or id in (select series_id from pl_event where series_id is not null and deleted_at is null and starts < $2 and over_at >= $1))`,
    [new Date(days[0] - DAY), new Date(days[1] + DAY)]);
  return expand(rows, await changedOf(db, rows.filter((r) => repeats(r)).map((r) => r.id)), [instant(days[0], zone), instant(days[1], zone)], days).sort(byStart);
}

/** Events with these words: what comes next first, then what is over, latest first. A series is listed once. */
export async function search(db: Pool, words: string, limit = 50): Promise<Item[]> {
  const like = words.split(/\s+/).map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  const { rows } = await db.query<Row>(
    `select * from pl_event where deleted_at is null and not cancelled and (title || ' ' || coalesce(location,'') || ' ' || coalesce(notes,'')) ilike all($1)
     order by starts desc limit 500`, [like]);
  const missing = rows.map((r) => r.series_id).filter((id) => id !== null && !rows.some((r) => r.id === id));
  const masters = new Map([...rows.filter((r) => !r.series_id), ...(missing.length ? (await db.query<Row>('select * from pl_event where id = any($1)', [missing])).rows : [])].map((r) => [r.id, r]));
  const kids = Map.groupBy(await changedOf(db, [...masters.keys()]), (k) => k.series_id);
  const now = Date.now();
  const found = rows.flatMap((r) => {
    if (r.series_id) return masters.has(r.series_id) ? [itemOf(r, +r.starts, +r.ends, masters.get(r.series_id))] : [];
    const s = seriesOf(r);
    if (!repeats(s)) return [itemOf(r, s.start, s.end)];
    const seen = (from: number, to: number) => expand([r], kids.get(r.id) ?? [], [from, to], [from, to]).filter((i) => !i.changed).sort(byStart);
    const one = seen(now, now + 400 * DAY)[0] ?? seen(now, now + 8000 * DAY)[0] ?? seen(s.start, now).at(-1);
    return one ? [one] : [];
  });
  const soon = found.filter((i) => Date.parse(i.end) >= now - DAY).sort(byStart);
  return [...soon, ...found.filter((i) => !soon.includes(i)).sort((a, b) => byStart(b, a))].slice(0, limit);
}

/* ---------- writing: always inside one transaction ---------- */

async function insert(c: PoolClient, row: Partial<Row> & Record<string, unknown>): Promise<number> {
  const keys = Object.keys(row);
  return (await c.query(`insert into pl_event(${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(row))).rows[0].id;
}
async function save(c: PoolClient, id: number, values: Record<string, unknown>) {
  const keys = Object.keys(values);
  await c.query(`update pl_event set ${[...keys.map((k, i) => `${k}=$${i + 2}`), 'version=version+1', 'changed_at=now()'].join(', ')} where id=$1`, [id, ...Object.values(values)]);
}
/** Deleted events stay for a moment, so that deleting can be undone. */
const bury = (c: PoolClient, id: number) => c.query('update pl_event set deleted_at=now(), version=version+1, changed_at=now() where (id=$1 or series_id=$1) and deleted_at is null', [id]);

export async function mayWrite(c: PoolClient | Pool, calendar: number) {
  const { rows } = await c.query('select writable from pl_calendar where id=$1', [calendar]);
  if (!rows[0]) throw new HttpError(404, 'That calendar no longer exists');
  if (!rows[0].writable) throw new HttpError(403, 'This calendar can only be read');
}

async function create(c: PoolClient, { when, rule, ...rest }: Input): Promise<number> {
  await mayWrite(c, rest.calendar_id);
  return insert(c, { ...rest, ...timing(align({ ...once(when), rule: forStoring(when, rule) })) });
}

/** The series (or single event), the occurrence meant by `origin`, and how it looks now. */
async function open(c: PoolClient, id: number, origin: string | null) {
  const { rows: [master] } = await c.query<Row>('select * from pl_event where id=$1 and series_id is null and deleted_at is null for update', [id]);
  if (!master) throw new HttpError(404, 'This event no longer exists');
  await mayWrite(c, master.calendar_id);
  const s = seriesOf(master);
  if (!repeats(s)) return { master, s, at: s.start, seen: s as When, kid: undefined, kids: [] as Row[] };
  const at = origin === null ? NaN : startOf(origin), kids = await changedOf(c, [id]), kid = kids.find((k) => k.origin === origin);
  if (kid?.cancelled || !occurrences(s, at, at + 1).includes(at)) throw new HttpError(404, 'This event has changed in the meantime. Please open it again.');
  const seen: When = kid ? seriesOf(kid) : { ...s, start: at, end: at + s.end - s.start };
  return { master, s, at, seen, kid, kids };
}
/** Whether anything of the series is left to see before this moment. */
const beganBefore = (s: Series, kids: Row[], at: number) => {
  const gone = new Set(kids.filter((k) => k.cancelled).map((k) => k.origin));
  return occurrences(s, s.start, at).some((t) => t < at && !gone.has(keyOf(s.allDay, t)));
};

/** Applies a change to a whole series, as seen from one of its occurrences. */
async function changeAll(c: PoolClient, id: number, origin: string | null, input: Partial<Input>) {
  const { master, s, at, seen, kid, kids } = await open(c, id, origin);
  const { when, rule, calendar_id, ...content } = input;
  const place = calendar_id === undefined ? {} : { calendar_id };
  if (!repeats(s) || rule === null) { // a single event, or a series that stops repeating and keeps only this one
    const w = when ?? seen;
    await save(c, id, { ...place, ...(kid ? contentOf(kid) : {}), ...content, ...timing(align({ ...once(w), rule: forStoring(w, rule ?? null) })) });
    for (const k of kids) await bury(c, k.id);
    return;
  }
  const next = when ?? seen, moved = when ? moveSeries(s, seen, when) : { series: s, follow: (t: number) => t };
  const series = rule === undefined ? moved.series : align({ ...moved.series, rule: forStoring(moved.series, rule) });
  await save(c, id, { ...place, ...content, ...timing(series) });

  // Changed occurrences keep what was changed about them and follow in everything else.
  const later: [number, string][] = [];
  for (const k of kids) {
    const old = startOf(k.origin!), start = moved.follow(old), key = keyOf(series.allDay, start);
    if ((when || rule) && !occurrences(series, start, start + 1).includes(start)) { await bury(c, k.id); continue; }
    const own = seriesOf(k), planned = own.start === old && own.end - own.start === s.end - s.start && own.allDay === s.allDay;
    const values: Record<string, unknown> = { ...place };
    if (when && (k === kid || planned)) Object.assign(values, timing(once(k === kid ? next : { ...series, start, end: start + series.end - series.start })));
    for (const f of CONTENT) if (f in content && (k === kid || JSON.stringify(k[f]) === JSON.stringify(master[f]))) values[f] = content[f];
    if (key !== k.origin) { values.origin = `moving ${k.id}`; later.push([k.id, key]); }
    if (Object.keys(values).length) await save(c, k.id, values);
  }
  for (const [kidId, key] of later) await c.query('update pl_event set origin=$2 where id=$1', [kidId, key]);
}

async function change(c: PoolClient, id: number, origin: string | null, scope: Scope, input: Partial<Input>): Promise<number[]> {
  if (input.calendar_id !== undefined) await mayWrite(c, input.calendar_id);
  const { master, s, at, seen, kid, kids } = await open(c, id, origin);
  if (!repeats(s) || scope === 'all') { await changeAll(c, id, origin, input); return []; }

  if (scope === 'one') {
    const { when, rule, calendar_id, ...content } = input;
    if (rule !== undefined || (calendar_id !== undefined && calendar_id !== master.calendar_id)) throw new HttpError(400, 'This can only be changed for the whole series');
    const values = { ...content, ...(when ? timing(once(when)) : {}) };
    if (kid) { await save(c, kid.id, values); return []; }
    return [await insert(c, { calendar_id: master.calendar_id, series_id: id, origin, ...contentOf(master), ...timing(once(seen)), ...values })];
  }

  if (!beganBefore(s, kids, at)) { await changeAll(c, id, origin, input); return []; }
  const { before, after } = splitSeries(s, at);
  await save(c, id, timing({ ...s, ...before }));
  const rest = await insert(c, { calendar_id: master.calendar_id, ...contentOf(master), ...timing({ ...s, start: at, end: at + s.end - s.start, ...after }) });
  for (const k of kids.filter((x) => startOf(x.origin!) >= at)) {
    await bury(c, k.id);
    await insert(c, { calendar_id: k.calendar_id, series_id: rest, origin: k.origin, cancelled: k.cancelled, ...contentOf(k), ...timing(seriesOf(k)) });
  }
  await changeAll(c, rest, origin, input);
  return [rest];
}

async function remove(c: PoolClient, id: number, origin: string | null, scope: Scope): Promise<number[]> {
  const { master, s, at, seen, kid, kids } = await open(c, id, origin);
  if (!repeats(s) || scope === 'all' || (scope === 'following' && !beganBefore(s, kids, at))) { await bury(c, id); return []; }
  if (scope === 'following') {
    await save(c, id, timing({ ...s, ...splitSeries(s, at).before }));
    for (const k of kids.filter((x) => startOf(x.origin!) >= at)) await bury(c, k.id);
    return [];
  }
  const over = lastEnd(s), gone = new Set(kids.filter((k) => k.cancelled).map((k) => k.origin)).add(origin);
  if (over !== null && occurrences(s, s.start, over).every((t) => gone.has(keyOf(s.allDay, t)))) { await bury(c, id); return []; }
  if (kid) { await save(c, kid.id, { cancelled: true }); return []; }
  return [await insert(c, { calendar_id: master.calendar_id, series_id: id, origin, cancelled: true, ...contentOf(master), ...timing(once(seen)) })];
}

/* ---------- undo ---------- */

type Undo = { db: Pool; before: Row[]; created: number[]; after: string; expires: number };
const undos = new Map<string, Undo>();
export const UNDO_SECONDS = 30;

/** Changes whenever somebody touches one of these events again. */
const stateOf = async (c: PoolClient, ids: number[]) =>
  (await c.query(`select string_agg(id || ':' || version, ',' order by id) s from pl_event where id = any($1) or series_id = any($1)`, [ids])).rows[0].s as string;

/** Runs a change and keeps what is needed to take it back. */
async function undoable(db: Pool, id: number | null, run: (c: PoolClient) => Promise<number[]>) {
  const made = await transaction(db, async (c) => {
    const before = id === null ? [] : (await c.query<Row>('select * from pl_event where (id=$1 or series_id=$1) and deleted_at is null for update', [id])).rows;
    const created = await run(c);
    return { before, created, after: await stateOf(c, [...before.map((r) => r.id), ...created]) };
  });
  for (const [k, u] of undos) if (u.expires < Date.now()) undos.delete(k);
  const undo = token(16);
  undos.set(undo, { db, ...made, expires: Date.now() + UNDO_SECONDS * 1000 });
  return { undo, id: id ?? made.created[0] };
}
export async function takeBack(db: Pool, key: string) {
  const u = undos.get(key);
  if (!u || u.db !== db || u.expires < Date.now()) throw new HttpError(410, 'It is too late to undo this');
  undos.delete(key);
  await transaction(db, async (c) => {
    if (await stateOf(c, [...u.before.map((r) => r.id), ...u.created]) !== u.after) throw new HttpError(409, 'This has changed since, so it cannot be undone');
    await c.query('delete from pl_event where id = any($1)', [u.created]);
    // Take the planned starts out of the way first: two of them may have changed places.
    await c.query(`update pl_event set origin='moving ' || id where id = any($1) and series_id is not null`, [u.before.map((r) => r.id)]);
    for (const r of u.before) await save(c, r.id, { calendar_id: r.calendar_id, origin: r.origin, cancelled: r.cancelled, deleted_at: null, ...contentOf(r), ...timing(seriesOf(r)) });
  });
}

export const createEvent = (db: Pool, input: Input) => undoable(db, null, async (c) => [await create(c, input)]);
export const changeEvent = (db: Pool, id: number, origin: string | null, scope: Scope, input: Partial<Input>) => undoable(db, id, (c) => change(c, id, origin, scope, input));
export const removeEvent = (db: Pool, id: number, origin: string | null, scope: Scope) => undoable(db, id, (c) => remove(c, id, origin, scope));
/** Empties the bin, once nothing in it can be undone any more. */
export const sweep = (db: Pool) => db.query(`delete from pl_event where deleted_at < now() - $1 * interval '1 second'`, [UNDO_SECONDS * 2]);
