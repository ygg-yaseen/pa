import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../../../db.ts';
import { insert, type Row, seriesOf, timing, YOURS } from '../events.ts';
import { UNDO_SECONDS } from '../undo.ts';
import { allFields, type Base, columnsOf, differs, type Field, fromGoogle, type GEvent, infoOf, occurrenceOf, originOf, plannedAt, same, type Shared, sharedOf, toGoogle } from './convert.ts';
import { endsRound, type Google, GoogleError } from './client.ts';
import { bury, type Linked, NOTHING, on, pathOf, set, take, unheard } from './pull.ts';

/* Sends what was changed in PA to Google. */

/** Guests are never mailed about what somebody does in PA. */
const QUIET = { sendUpdates: 'none' };
const isDirty = (r: Row) => r.version !== r.sent;
/** Deleting can still be undone for a while. Until then Google does not hear of it. */
const settled = (at: Date) => Math.max(0, +at + UNDO_SECONDS * 1000 - Date.now());

/** Sends everything that is waiting. Gives the milliseconds until something else will be ready, or null. */
export async function push(db: Pool, google: Google, say: (left: number) => void = () => {}): Promise<{ sent: number; next: number | null }> {
  await handOver(db);
  const { rows } = await db.query<{ family: number }>(
    `select distinct coalesce(e.series_id, e.id) family from pl_event e join pl_calendar k on k.id=e.calendar_id
     where e.version is distinct from e.sent and (k.google_id is not null or e.google_id is not null) order by 1`);
  let sent = 0, next: number | null = null;
  for (const [i, { family }] of rows.entries()) {
    if (rows.length > 10 && i % 10 === 0) say(rows.length - i);
    for (let turn = 0; ; turn++) {
      try {
        const wait = await pushFamily(db, google, family);
        if (wait === null) sent++; else next = Math.min(next ?? Infinity, wait);
        break;
      } catch (e) {
        const known = e instanceof GoogleError;
        if (known && endsRound(e)) throw e;
        if (turn < (known ? (e.problem === 'stale' ? 4 : 0) : 1)) continue; // stale: it has been read again, so try with what is there now
        if (!known) console.error(`google: could not send event ${family}:`, e);
        // Google does not want this one, or PA stumbles over it. Say so, and go on with the others.
        await db.query(`update pl_event set google_error=$2, sent=version + case when deleted_at is null or google_base is null then 0 else 1 end,
          version=version + case when deleted_at is null or google_base is null then 0 else 1 end, deleted_at=case when google_base is null then deleted_at end
          where (id=$1 or series_id=$1) and version is distinct from sent`, [family, known ? e.message : 'PA could not send this change']); // what Google would not delete is still there
        sent++;
        break;
      }
    }
  }
  return { sent, next };
}
/** When an occurrence was changed, put back and changed again, the last record takes over the one Google knows. */
const handOver = (db: Pool) => transaction(db, async (c) => {
  const { rows } = await c.query<Row & { next: number }>(
    `select o.*, n.id next from pl_event o join pl_event n on n.series_id=o.series_id and n.origin=o.origin and n.deleted_at is null and n.google_id is null
     where o.deleted_at is not null and o.google_id is not null and o.version is distinct from o.sent for update of o, n`);
  for (const { id, version, next, google_id, google_home, google_etag, google_base, google_info } of rows) {
    await set(c, id, { ...NOTHING, sent: version });
    await set(c, next, { google_id, google_home, google_etag, google_base, google_info, sent: null });
  }
});
export async function waiting(db: Pool): Promise<number> {
  return (await db.query(`select count(distinct coalesce(e.series_id, e.id))::int n from pl_event e join pl_calendar k on k.id=e.calendar_id where e.version is distinct from e.sent and (k.google_id is not null or e.google_id is not null)`)).rows[0].n;
}

/** Notes what Google has now. The row counts as sent, unless somebody has changed it again since `r` was read. */
async function noted(db: Pool, r: Row, g: GEvent, zone: string, more: Record<string, unknown> = {}) {
  await transaction(db, async (c) => {
    const { rows: [now] } = await c.query<Row>('select * from pl_event where id=$1 for update', [r.id]);
    if (!now) return;
    const there = fromGoogle(g, zone), clean = now.version === r.version;
    if (r.series_id !== null) { there.time.rule = null; there.time.dates = []; }
    // Google may tidy what it gets, a title for example. Then PA shows the same.
    const own = columnsOf(there, now.time_zone), tidy = clean && !same(there, sharedOf(now)) ? { ...own.content, ...timing(own.series) } : {};
    const base: Base = r.series_id === null ? there : { ...there, origin: r.origin! };
    await set(c, r.id, { google_id: g.id, google_etag: g.etag ?? null, google_base: base, google_info: infoOf(g), google_error: null, ...tidy, ...(clean ? { sent: now.version } : {}), ...more });
    Object.assign(r, { google_id: g.id, google_etag: g.etag ?? null, google_base: base });
  });
}
/** Nothing to do in Google, or it is done. */
const done = (db: Pool | PoolClient, r: Row, more: Record<string, unknown> = {}) => set(db, r.id, { google_error: null, ...more, sent: r.version });
const quietly = async (run: () => Promise<unknown>) => { try { await run(); } catch (e) { if (!(e instanceof GoogleError) || e.problem !== 'gone') throw e; } };

/** One event, or one series with its changed occurrences. Gives the time to wait when it is too early. */
async function pushFamily(db: Pool, google: Google, id: number): Promise<number | null> {
  const { rows: [m] } = await db.query<Row>('select * from pl_event where id=$1', [id]);
  if (!m) return null;
  const { rows: kids } = await db.query<Row>('select * from pl_event where series_id=$1 order by id', [id]);
  const { rows: [cal] } = await db.query<Linked>('select id, google_id, zone, sync_token, writable from pl_calendar where id=$1', [m.calendar_id]);
  if (!cal) return null; // it was removed a moment ago
  const all = [m, ...kids];
  const keep = async (r: Row, values: Partial<Row>) => { await set(db, r.id, values); Object.assign(r, values); };

  /* Deleted, or moved to a calendar that is only in PA */
  if (m.deleted_at !== null || cal.google_id === null) {
    if (m.google_id && isDirty(m)) { // otherwise it is Google that deleted it
      const wait = settled(m.deleted_at ?? m.changed_at);
      if (wait) return wait;
      await quietly(() => google.send('DELETE', pathOf(m.google_home!, m.google_id!), { query: QUIET }));
    }
    for (const r of all) await done(db, r, { ...NOTHING, google_info: null });
    return null;
  }

  const zone = cal.zone, here = sharedOf(m), series = seriesOf(m), may = (f: Field) => !m.google_info?.locked || (YOURS as readonly string[]).includes(f);
  if (m.google_id && m.google_home !== cal.google_id) await move(db, google, m, kids, cal.google_id);
  if (!m.google_id || !m.google_base) {
    // PA chooses the id and keeps it first. If the answer gets lost, a second try finds the event instead of adding another.
    const own = m.google_id ?? randomBytes(16).toString('hex');
    if (!m.google_id) { await set(db, m.id, { google_id: own, google_home: cal.google_id }); Object.assign(m, { google_id: own, google_home: cal.google_id }); }
    unheard.set(own, here);
    try { await noted(db, m, await google.send<GEvent>('POST', pathOf(cal.google_id), { query: QUIET, body: { id: own, ...toGoogle(here, allFields, { change: false }) } }), zone); unheard.delete(own); } catch (e) {
      if (!(e instanceof GoogleError) || e.problem !== 'exists') throw e;
      const g = await google.get<GEvent>(pathOf(cal.google_id, own));
      await set(db, m.id, { google_etag: g.etag ?? null, google_base: fromGoogle(g, zone), google_info: infoOf(g) });
      unheard.delete(own);
      throw new GoogleError('stale', 'This is in Google already');
    }
  } else if (isDirty(m)) {
    const changes = differs(here, m.google_base);
    // Google may drop changed occurrences when their series moves. From then on PA looks before it relies on them.
    if (changes.includes('time')) for (const k of kids) if (k.google_base) await keep(k, { google_base: { ...k.google_base, unsure: true }, sent: null });
    if (changes.length) {
      try { await noted(db, m, await change(google, cal.google_id, m, toGoogle(here, changes, { change: true, emails: m.google_info?.emails }), here), zone); } catch (e) { return readAgain(db, google, cal, m, e); }
    } else await done(db, m);
  }

  /* Occurrences that are as planned again, or planned for another time. What Google has under their old name is put right first. */
  const left = new Set<string>(), heirOf = (k: Row) => kids.find((x) => x !== k && x.deleted_at === null && x.origin === k.google_base!.origin);
  for (let leaving = kids.filter((k) => k.google_base && isDirty(k) && (k.deleted_at !== null || k.origin !== k.google_base.origin)); leaving.length;) {
    const k = leaving.find((x) => !heirOf(x)?.google_id) ?? leaving[0], base = k.google_base!, at = base.origin!, heir = heirOf(k), id = k.google_id!;
    leaving = leaving.filter((x) => x !== k);
    left.add(id);
    if (!heir && on(series, at)) { // Google keeps a record of its own for it, so PA does too.
      const as = plannedAt(here, at), { content, series: s } = columnsOf(as, m.time_zone);
      let g: GEvent | null = null;
      await quietly(async () => { g = await change(google, cal.google_id, k, { ...toGoogle(as, allFields.filter(may), { change: true, once: true }), status: 'confirmed' }, as, false); });
      await transaction(db, async (c) => {
        await set(c, k.id, NOTHING);
        if (g) await insert(c, { calendar_id: m.calendar_id, series_id: m.id, origin: at, ...content, ...timing(s), google_id: id, google_home: cal.google_id, google_etag: g.etag ?? null, google_base: { ...as, origin: at }, sent: 1 });
      });
      Object.assign(k, NOTHING);
      continue;
    }
    if (!heir && !base.cancelled) await quietly(() => google.send('DELETE', pathOf(cal.google_id, id), { query: QUIET }));
    await keep(k, NOTHING);
    if (heir && !heir.google_id) await keep(heir, { google_id: id, google_home: cal.google_id, google_etag: null, google_base: { ...base, unsure: true }, sent: null });
  }

  let wait: number | null = null;
  for (const k of kids.filter(isDirty)) {
    if (k.deleted_at !== null) { await done(db, k); continue; }
    if (k.cancelled && !k.google_base?.cancelled) { const time = settled(k.changed_at); if (time) { wait = Math.min(wait ?? Infinity, time); continue; } }
    const planned = plannedAt(here, k.origin!), now = sharedOf(k), unsure = k.google_base?.unsure;
    let was: Shared | null = k.google_base;
    if (unsure) {
      let g: GEvent | null = null;
      await quietly(async () => { g = await google.get<GEvent>(pathOf(cal.google_id, k.google_id!)); });
      if (g) { was = occurrenceOf(g, zone, planned); k.google_etag = (g as GEvent).etag ?? null; } else { was = null; await keep(k, NOTHING); }
    }
    if (!was) {
      const found = await find(google, cal.google_id, m.google_id!, k.origin!);
      if (!found) { // Google's series does not come by then
        if (on(series, k.origin!)) await done(db, k, { google_error: 'Google does not have this day in the series' }); else await bury(db, k);
        continue;
      }
      was = left.has(found.id) || found.status === 'cancelled' ? occurrenceOf(found, zone, planned) : planned;
      if (same(now, was) && !left.has(found.id)) { await bury(db, k); continue; } // like all the others: Google has no record of it, so PA needs none
      // The answer may get lost. Then PA still knows that Google may have changed this one.
      await keep(k, { google_id: found.id, google_home: cal.google_id, google_etag: null, google_base: { ...was, origin: k.origin!, unsure: true } });
    }
    if (k.cancelled) {
      if (!was.cancelled) await quietly(() => google.send('DELETE', pathOf(cal.google_id, k.google_id!), { query: QUIET }));
      await done(db, k, { google_id: k.google_id, google_home: cal.google_id, google_etag: null, google_base: { ...planned, cancelled: true, origin: k.origin } });
      continue;
    }
    const fields = (was.cancelled ? allFields : differs(now, was)).filter(may);
    if (!fields.length && !k.google_base?.unsure) { await done(db, k); continue; }
    if (!fields.length && may('title')) fields.push('title'); // so that Google certainly has a record of it
    try { await noted(db, k, await change(google, cal.google_id, k, { ...toGoogle(now, fields, { change: true, once: true, emails: k.google_info?.emails }), status: 'confirmed' }, now), zone, { google_home: cal.google_id }); } catch (e) { return readAgain(db, google, cal, k, e); }
  }
  return wait;
}
/** `next`: how it should look afterwards. Then PA knows its own change again, should the answer get lost. */
async function change(google: Google, calendar: string, { google_id, google_etag }: Row, body: object, next: Shared, checked = true): Promise<GEvent> {
  unheard.set(google_id!, next);
  const g = await google.send<GEvent>('PATCH', pathOf(calendar, google_id!), { query: QUIET, body, etag: checked ? google_etag : null });
  unheard.delete(google_id!);
  return g;
}

/** Takes over what Google has when it is newer than PA thought, then says "stale" so that the rest is tried again. */
async function readAgain(db: Pool, google: Google, cal: Linked, r: Row, e: unknown): Promise<never> {
  if (!(e instanceof GoogleError) || e.problem !== 'offline') unheard.delete(r.google_id!);
  if (!(e instanceof GoogleError) || (e.problem !== 'stale' && e.problem !== 'gone')) throw e;
  let g: GEvent | null = null;
  try { g = await google.get<GEvent>(pathOf(cal.google_id, r.google_id!)); } catch (e2) { if (!(e2 instanceof GoogleError) || e2.problem !== 'gone') throw e2; }
  if (!g && r.series_id !== null) await set(db, r.id, { ...NOTHING, sent: null }); // the series has moved: look for it under another name
  else await transaction(db, (c) => take(c, cal, [g ?? { id: r.google_id!, status: 'cancelled' }]));
  throw new GoogleError('stale', 'This was changed in Google in the meantime');
}

/** Google's own name for one occurrence of a series. */
async function find(google: Google, calendar: string, series: string, origin: string): Promise<GEvent | null> {
  const is = (g: GEvent) => Boolean(g.originalStartTime && originOf(g.originalStartTime) === origin);
  try {
    const { items = [] } = await google.get<{ items?: GEvent[] }>(`${pathOf(calendar, series)}/instances`, { originalStart: origin, showDeleted: true, maxResults: 25 });
    const found = items.find(is);
    if (found) return found;
  } catch (e) { if (!(e instanceof GoogleError) || !['gone', 'refused'].includes(e.problem)) throw e; }
  // Named the way Google has always done it. Only believed when Google says it is the right one.
  try { const g = await google.get<GEvent>(pathOf(calendar, `${series}_${origin.replace(/[-:]/g, '')}`)); return is(g) ? g : null; } catch (e) { if (!(e instanceof GoogleError) || e.problem !== 'gone') throw e; return null; }
}

/** To another of the account's calendars. Where Google will not move an event, it is added there and taken away here. */
async function move(db: Pool, google: Google, m: Row, kids: Row[], to: string) {
  const from = m.google_home!;
  try {
    if (!m.google_base) throw new GoogleError('gone', 'Google may never have had this');
    const g = await google.send<GEvent>('POST', `${pathOf(from, m.google_id!)}/move`, { query: { destination: to, ...QUIET } });
    await set(db, m.id, { google_home: to, google_etag: g.etag ?? null });
    Object.assign(m, { google_home: to, google_etag: g.etag ?? null });
    for (const k of kids) { await set(db, k.id, { google_home: k.google_id ? to : null, google_etag: null }); Object.assign(k, { google_home: k.google_id ? to : null, google_etag: null }); }
  } catch (e) {
    if (!(e instanceof GoogleError) || endsRound(e)) throw e;
    await quietly(() => google.send('DELETE', pathOf(from, m.google_id!), { query: QUIET }).catch((e2) => { if (endsRound(e2)) throw e2; }));
    for (const r of [m, ...kids]) { const none = { ...NOTHING, google_info: null, sent: null }; await set(db, r.id, none); Object.assign(r, none); }
  }
}
