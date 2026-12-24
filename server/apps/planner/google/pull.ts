import type { Pool, PoolClient } from 'pg';
import { transaction } from '../../../db.ts';
import { insert, type Row, seriesOf, timing } from '../events.ts';
import { keyOf, occurrences, repeats, type Series, startOf } from '../series.ts';
import { isZone } from '../zone.ts';
import { calendarFrom, columnsOf, type GCalendar, type GEvent, fromGoogle, infoOf, merge, occurrenceOf, originOf, plannedAt, same, type Shared, sharedOf } from './convert.ts';
import { type Google, GoogleError } from './client.ts';

/* Brings what is in Google into PA. */

export type Linked = { id: number; google_id: string; zone: string; sync_token: string | null; writable: boolean };
export const pathOf = (calendar: string, event?: string) => `/calendars/${encodeURIComponent(calendar)}/events${event === undefined ? '' : `/${encodeURIComponent(event)}`}`;

/* ---------- calendars ---------- */

export const mayChange = (g: GCalendar) => ['owner', 'writer', 'writerWithoutPrivateAccess'].includes(g.accessRole ?? '');
/** Reads the account's calendars and keeps PA's in step with them. Says whether anything changed. */
export async function pullCalendars(db: Pool, google: Google, email: string | null): Promise<{ changed: boolean; email: string }> {
  const all = await listCalendars(google), primary = all.find((g) => g.primary);
  if (!primary) throw new GoogleError('refused', 'This Google account has no calendar');
  if (email && primary.id !== email) throw new GoogleError('refused', `This is another account than ${email}`);
  const changed = await transaction(db, async (c) => {
    // Whatever is ticked in Google comes along. After that, PA's own switches decide.
    const known = new Map((await c.query('select google_id, sync from pl_google_calendar')).rows.map((r) => [r.google_id, r.sync as boolean]));
    let did = false;
    for (const g of all) if (!known.has(g.id)) { const sync = Boolean(g.primary || (g.selected && !g.hidden)); known.set(g.id, sync); await c.query('insert into pl_google_calendar values ($1,$2)', [g.id, sync]); }
    const have = new Map((await c.query('select * from pl_calendar where google_id is not null')).rows.map((r) => [r.google_id as string, r]));
    for (const g of all.filter((x) => known.get(x.id)).sort((a, b) => Number(b.primary ?? false) - Number(a.primary ?? false))) {
      const now = calendarFrom(g), writable = mayChange(g);
      const zone = g.timeZone && isZone(g.timeZone) ? g.timeZone : 'UTC', row = have.get(g.id);
      have.delete(g.id);
      if (!row) {
        await c.query('insert into pl_calendar(name,color,reminders,writable,zone,google_id,google_base) values ($1,$2,$3,$4,$5,$6,$7)', [now.name, now.color, now.reminders, writable, zone, g.id, now]);
        did = true;
        continue;
      }
      // A name or colour chosen in PA stays, until Google has a new one.
      const was = row.google_base as typeof now, next = { name: now.name === was.name ? row.name : now.name, color: now.color === was.color ? row.color : now.color, reminders: String(now.reminders) === String(was.reminders) ? row.reminders : now.reminders };
      if (JSON.stringify([next.name, next.color, next.reminders, writable, zone]) === JSON.stringify([row.name, row.color, row.reminders, row.writable, row.zone]) && JSON.stringify(was) === JSON.stringify(now)) continue;
      await c.query('update pl_calendar set name=$2, color=$3, reminders=$4, writable=$5, zone=$6, google_base=$7 where id=$1', [row.id, next.name, next.color, next.reminders, writable, zone, now]);
      did = true;
    }
    for (const row of have.values()) { await c.query('delete from pl_calendar where id=$1', [row.id]); did = true; } // no longer in the account, or switched off
    if (!email) { // The first time: from now on, new events go to Google. A calendar that was never used only gets in the way.
      const { rows: [mine] } = await c.query('select id from pl_calendar where google_id=$1', [primary.id]);
      await c.query('delete from pl_calendar k where google_id is null and not exists (select 1 from pl_event where calendar_id=k.id)');
      if (mine) await c.query(`insert into pl_setting values ('default_calendar',$1) on conflict (key) do update set value=excluded.value`, [JSON.stringify(mine.id)]);
    }
    await c.query('update pl_google set email=$1, listed_at=now()', [primary.id]);
    return did;
  });
  return { changed, email: primary.id };
}
export async function listCalendars(google: Google): Promise<GCalendar[]> {
  const all: GCalendar[] = [];
  for (let pageToken: string | undefined; ;) {
    const page = await google.get<{ items?: GCalendar[]; nextPageToken?: string }>('/users/me/calendarList', { maxResults: 250, showHidden: true, pageToken });
    all.push(...(page.items ?? []).filter((g) => !g.deleted));
    if (!page.nextPageToken) return all;
    pageToken = page.nextPageToken;
  }
}

/* ---------- events ---------- */

/** Where you work is not an event, and neither is something without a time. */
const wanted = (g: GEvent) => g.eventType !== 'workingLocation' && (g.status === 'cancelled' || Number.isFinite(Date.parse(g.start?.date ?? g.start?.dateTime ?? '')));
type Page = { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string };
async function listEvents(google: Google, calendar: string, query: Record<string, string | boolean | undefined>): Promise<{ items: GEvent[]; token: string | null }> {
  const items = new Map<string, GEvent>();
  for (let pageToken: string | undefined; ;) {
    const page = await google.get<Page>(pathOf(calendar), { maxResults: 2500, ...query, pageToken });
    for (const g of page.items ?? []) if (wanted(g)) items.set(g.id, g);
    if (!page.nextPageToken) return { items: [...items.values()], token: page.nextSyncToken ?? null };
    pageToken = page.nextPageToken;
  }
}
/** A series with all its changed occurrences, as they are in Google now. */
export const wholeSeries = async (google: Google, calendar: string, uid: string) => (await listEvents(google, calendar, { iCalUID: uid, showDeleted: true })).items;

/** Fetches what is new in one calendar and takes it over. Says whether anything changed. */
export async function pull(db: Pool, google: Google, cal: Linked): Promise<boolean> {
  let list: Awaited<ReturnType<typeof listEvents>> | null = null, whole = cal.sync_token === null;
  if (!whole) {
    try { list = await listEvents(google, cal.google_id, { syncToken: cal.sync_token! }); } catch (e) {
      if (!(e instanceof GoogleError) || (e.problem !== 'gone' && e.problem !== 'refused')) throw e;
      whole = true; // Google no longer remembers what we had: compare everything
    }
  }
  list ??= await listEvents(google, cal.google_id, {});
  // When a series moved in Google, its changed occurrences may be gone without a word, and one that is new here may have some already. Look at all of it.
  const series = new Map<string, Set<string>>();
  if (!whole && list.items.length) {
    const { rows } = await db.query<Row>('select * from pl_event where google_home=$1 and google_id = any($2) and series_id is null', [cal.google_id, list.items.map((g) => g.id)]);
    for (const g of [...list.items]) {
      const r = rows.find((x) => x.google_id === g.id), was = r?.google_base?.time;
      if (g.status === 'cancelled' || g.recurringEventId || !g.iCalUID || (r && g.etag === r.google_etag) || (!g.recurrence && !(was && repeats(was)))) continue;
      if (was && JSON.stringify(fromGoogle(g, cal.zone).time) === JSON.stringify(was)) continue;
      const full = await wholeSeries(google, cal.google_id, g.iCalUID);
      for (const x of full) if (!list.items.some((y) => y.id === x.id && y.etag !== x.etag)) list.items = [...list.items.filter((y) => y.id !== x.id), x];
      series.set(g.id, new Set(full.filter((x) => x.recurringEventId === g.id).map((x) => x.id)));
    }
  }
  const { items, token } = list;
  return transaction(db, async (c) => {
    // Somebody may have switched this calendar off in the meantime.
    if (!(await c.query('select 1 from pl_calendar where id=$1 and google_id=$2 for update', [cal.id, cal.google_id])).rowCount) return false;
    const { changed, held } = await take(c, cal, items, whole, series);
    await c.query('update pl_calendar set sync_token=$2, synced_at=now() where id=$1', [cal.id, held ? cal.sync_token : token]);
    return changed;
  });
}

const dirty = (r: Row) => r.version !== r.sent;
/** What PA sent without hearing back, by Google's id. When Google turns out to have it, nobody else has changed anything. */
export const unheard = new Map<string, Shared>();
/** Whether a series comes by at this time. */
export const on = (s: Series, origin: string) => { const at = startOf(origin); return repeats(s) && Number.isFinite(at) && keyOf(s.allDay, at) === origin && occurrences(s, at, at + 1).includes(at); };
/** For a record that Google has no part in any more */
export const NOTHING = { google_id: null, google_home: null, google_etag: null, google_base: null };
const nothing = Object.keys(NOTHING).map((k) => `${k}=null`).join(', ');
/** Gone in Google, so gone here. */
export const bury = (c: Pool | PoolClient, r: Row) => c.query(`update pl_event set ${nothing}, deleted_at=coalesce(deleted_at, now()), version=version+1, sent=version+1, google_error=null, changed_at=now() where id=$1`, [r.id]);

/**
 * Takes events over as they are in Google now. `whole`: these are all there are. `series`: these are all the changed occurrences of some series.
 * `held`: something has to wait, because its series was deleted here and that can still be undone. Google has to tell it again.
 */
export async function take(c: PoolClient, cal: Linked, items: GEvent[], whole = false, series = new Map<string, Set<string>>()): Promise<{ changed: boolean; held: boolean }> {
  const ids = [...new Set(items.flatMap((g) => [g.id, ...(g.recurringEventId ? [g.recurringEventId] : [])]))];
  const { rows } = await c.query<Row>(
    `select * from pl_event where google_home=$1 and ($2 or google_id = any($3) or series_id in (select id from pl_event where google_home=$1 and google_id = any($3))) for update`, [cal.google_id, whole, ids]);
  // Occurrences changed here that Google has not heard of yet
  const loose = (await c.query<Row>('select * from pl_event where series_id = any($1) and google_id is null and deleted_at is null for update', [rows.filter((r) => r.series_id === null).map((r) => r.id)])).rows;
  const byId = new Map(rows.map((r) => [r.google_id!, r])), byOrigin = new Map([...rows.filter((r) => r.series_id !== null && r.deleted_at === null), ...loose].map((r) => [`${r.series_id} ${r.origin}`, r]));
  const gone = new Set(items.filter((g) => g.status === 'cancelled' && !g.recurringEventId).map((g) => g.id));
  let changed = false, held = false;

  const write = async (g: GEvent, row: Row | undefined, there: Shared, more: Record<string, unknown> = {}, base = there, origin?: string) => {
    const { content, series: s } = columnsOf(there, row?.time_zone ?? cal.zone);
    const google = { google_id: g.id, google_home: cal.google_id, google_etag: g.etag ?? null, google_base: origin ? { ...there, origin } : there, google_info: infoOf(g), google_error: null };
    if (!row) {
      const fresh = { calendar_id: cal.id, ...content, ...timing(s), ...google, version: 1, sent: 1, ...more };
      const id = await insert(c, fresh);
      byId.set(g.id, { ...fresh, id, series_id: (more.series_id as number | undefined) ?? null, origin: (more.origin as string | undefined) ?? null, deleted_at: null, changed_at: new Date() } as unknown as Row);
      changed = true;
      return;
    }
    const here = sharedOf(row), own = unheard.get(g.id), mine = own && same(own, there), later = mine || +row.changed_at > Date.parse(g.updated ?? '1970-01-01');
    if (row.deleted_at !== null && dirty(row) && later) { await set(c, row.id, google); return; } // deleted here since: Google hears of it soon
    const next = dirty(row) && row.deleted_at === null ? merge(here, mine ? there : row.google_base ?? base, there, later) : there;
    const columns = columnsOf(next, row.time_zone), news = !same(next, here) || row.deleted_at !== null, done = same(next, there);
    await set(c, row.id, { ...google, ...more, ...(news ? { ...columns.content, ...timing(columns.series), deleted_at: null, changed_at: new Date() } : {}), version: row.version + (news ? 1 : 0), sent: done ? row.version + (news ? 1 : 0) : null });
    if (news || JSON.stringify(row.google_info) !== JSON.stringify(google.google_info) || row.google_error) changed = true;
    Object.assign(row, columns.content, timing(columns.series), { google_base: there, deleted_at: null, version: row.version + (news ? 1 : 0) });
  };

  /** One that PA stumbles over is left out, so that all the others still arrive. */
  const each = async (list: GEvent[], run: (g: GEvent) => Promise<void>) => {
    for (const g of list) {
      await c.query('savepoint one');
      try { await run(g); } catch (e) { await c.query('rollback to savepoint one'); console.error(`google: left out event ${g.id}:`, e); }
      await c.query('release savepoint one');
    }
  };
  const known = (g: GEvent) => g.status !== 'cancelled' && Boolean(g.etag) && byId.get(g.id)?.google_etag === g.etag;

  await each(items.filter((x) => !x.recurringEventId && !known(x)), async (g) => {
    const row = byId.get(g.id);
    if (g.status !== 'cancelled') await write(g, row, fromGoogle(g, cal.zone));
    else if (row) { await bury(c, row); await buryKids(c, row.id); row.deleted_at = new Date(); changed = true; }
  });
  await each(items.filter((x) => x.recurringEventId && !gone.has(x.recurringEventId)), async (g) => {
    const master = byId.get(g.recurringEventId!), row = byId.get(g.id);
    if (!master || master.series_id !== null) { // somebody shared a single occurrence of theirs
      if (g.status === 'cancelled') { if (row && row.deleted_at === null) { await bury(c, row); changed = true; } } else if (row?.google_etag !== g.etag) await write(g, row, fromGoogle(g, cal.zone));
      return;
    }
    if (master.deleted_at !== null) { held ||= dirty(master); return; }
    if (!g.originalStartTime) return;
    const origin = originOf(g.originalStartTime), planned = plannedAt(master.google_base ?? sharedOf(master), origin), known = row ?? byOrigin.get(`${master.id} ${origin}`);
    if (known && known.google_etag === g.etag && g.etag) return;
    const there = occurrenceOf(g, cal.zone, planned);
    // When the series was moved here since, its occurrences have moved along. They stay where they are now.
    const moved = known?.google_base?.origin && known.origin !== known.google_base.origin && dirty(known);
    if (known && known.origin !== origin && !moved) { const other = byOrigin.get(`${master.id} ${origin}`); if (other && other.id !== known.id) await bury(c, other); }
    await write(g, known, there, { series_id: master.id, origin: moved ? known.origin : origin }, planned, origin);
  });

  // Changed here, but the series no longer comes by at that time.
  for (const m of rows.filter((r) => r.series_id === null && r.deleted_at === null)) {
    const s = seriesOf(byId.get(m.google_id!)!);
    for (const k of loose.filter((x) => x.series_id === m.id && !on(s, x.origin!))) { await bury(c, k); changed = true; }
  }
  // What is not in a complete list is gone.
  const seen = new Set(items.map((g) => g.id));
  for (const r of rows) {
    if (r.deleted_at !== null || !r.google_base) continue;
    const master = r.series_id === null ? undefined : rows.find((m) => m.id === r.series_id), all = master && series.get(master.google_id!);
    if (whole ? seen.has(r.google_id!) : !all || all.has(r.google_id!)) continue;
    if (master && dirty(r) && on(seriesOf(master), r.origin!)) { await set(c, r.id, { google_base: { ...r.google_base, unsure: true } }); continue; } // changed here since: it goes there again
    await bury(c, r);
    if (r.series_id === null) await buryKids(c, r.id);
    changed = true;
  }
  return { changed, held };
}
const buryKids = (c: PoolClient, series: number) => c.query(`update pl_event set ${nothing}, deleted_at=coalesce(deleted_at, now()), version=version+1, sent=version+1, changed_at=now() where series_id=$1`, [series]);
export async function set(c: Pool | PoolClient, id: number, values: Record<string, unknown>) {
  const keys = Object.keys(values);
  await c.query(`update pl_event set ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')} where id=$1`, [id, ...Object.values(values)]);
}
