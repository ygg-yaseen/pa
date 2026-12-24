import type { Pool, PoolClient } from 'pg';
import { listen, tell } from '../live.ts';
import { sweep } from '../undo.ts';
import { connect, type Google, GoogleError, readAccount } from './client.ts';
import { type Linked, pull, pullCalendars } from './pull.ts';
import { push, waiting } from './push.ts';

/* Keeps a database in step with Google for as long as it is open. */

const SECOND = 1000, MINUTE = 60 * SECOND;
/** How often to look for news: in your own calendars, in those that can only be read, and in the list of calendars. */
const OWN = MINUTE, READ = 30 * MINUTE, LIST = 15 * MINUTE;
/** Several changes in a row go together. */
const PAUSE = SECOND;

type Engine = {
  stop: AbortController; ended: Promise<void>; wake: () => void; deaf: () => void;
  /** When to look for news in Google, and when to send what is waiting here. */
  pullAt: number; pushAt: number; everything: boolean;
  /** People waiting for the next look at everything to end */
  callers: (() => void)[];
  doing: string | null; failures: number; way: { refresh: string; google: Google } | null;
};
const engines = new Map<Pool, Engine>();

export function startSync(db: Pool) {
  if (engines.has(db)) return;
  const e: Engine = {
    stop: new AbortController(), ended: Promise.resolve(), wake: () => {}, pullAt: 0, pushAt: Infinity, everything: false, callers: [], doing: null, failures: 0, way: null,
    deaf: listen(db, (m) => { if (m.events && m.by !== 'google') { e.pushAt = Date.now() + PAUSE; e.wake(); } }),
  };
  engines.set(db, e);
  e.ended = run(db, e);
}
export async function stopSync(db: Pool) {
  const e = engines.get(db);
  if (!e) return;
  engines.delete(db);
  e.deaf(); e.stop.abort(); e.wake();
  await e.ended;
}
/** Looks for news now, and ends when that is done. `everything`: also in calendars that rarely change, and for new calendars. */
export function syncNow(db: Pool, everything = true): Promise<void> {
  const e = engines.get(db);
  if (!e) return Promise.resolve();
  return new Promise((done) => { e.callers.push(done); e.pullAt = 0; e.everything ||= everything; e.wake(); });
}

async function run(db: Pool, e: Engine) {
  await null; // the database is still being opened
  while (!e.stop.signal.aborted) {
    const next = Math.min(e.pullAt, e.pushAt), now = Date.now();
    if (next > now) {
      await new Promise<void>((go) => { const t = setTimeout(go, Math.min(next - now, 2 ** 31 - 1)); e.wake = () => { clearTimeout(t); go(); }; });
      e.wake = () => {};
      continue;
    }
    const callers = e.pullAt <= now ? e.callers.splice(0) : [];
    try { await round(db, e, e.pullAt <= now); } catch (x) {
      if (!e.stop.signal.aborted) console.error('google:', x);
      e.pullAt = Date.now() + MINUTE; // the database could not be reached
    }
    e.doing = null;
    callers.forEach((done) => done());
  }
  e.callers.splice(0).forEach((done) => done());
}

const linked = async (db: Pool) => (await db.query<Linked & { name: string; synced_at: Date | null }>('select id, name, google_id, zone, sync_token, writable, synced_at from pl_calendar where google_id is not null order by writable desc, id')).rows;

async function round(db: Pool, e: Engine, look: boolean) {
  const everything = look && e.everything;
  e.pushAt = Infinity;
  if (look) { e.pullAt = Infinity; e.everything = false; }
  const account = await readAccount(db);
  if (!account?.client || !account.refresh) return; // nothing to do until somebody signs in
  if (e.way?.refresh !== account.refresh) e.way = { refresh: account.refresh, google: connect(account.client, account.refresh, e.stop.signal) };
  const { google } = e.way;

  // PA may be running twice. Then only one of them talks to Google at a time.
  const lock = await db.connect();
  let mine = false;
  try {
    mine = (await lock.query('select pg_try_advisory_lock(7202) ok')).rows[0].ok;
    if (!mine) { e.pullAt = Date.now() + 10 * SECOND; e.everything ||= everything; return; }
    try {
      if (look) await fetchNews(db, e, google, everything || !account.listed_at || Date.now() - +account.listed_at > LIST, everything, account.email);
      const { sent, next } = await push(db, google, (left) => say(db, e, `Sending ${left} changes to Google`));
      if (sent) tell(db, { events: true, by: 'google' });
      if (next !== null) e.pushAt = Math.min(e.pushAt, Date.now() + next);
      if (look) { e.pullAt = Math.min(e.pullAt, Date.now() + OWN); await sweep(db); }
      e.failures = 0;
      if (look || account.problem) await db.query('update pl_google set problem=null, message=null, synced_at=now()');
      if (account.problem) tell(db, { meta: true });
    } catch (x) {
      if (e.stop.signal.aborted) return;
      const problem = x instanceof GoogleError ? x.problem : 'trouble';
      if (problem === 'trouble') console.error('google:', x);
      const message = x instanceof GoogleError ? x.message : 'Something went wrong while PA was talking to Google';
      // Try again soon, then less and less often. When somebody has to sign in, that starts it again.
      const wait = Math.min(15 * SECOND * 2 ** e.failures++, problem === 'offline' ? 2 * MINUTE : 15 * MINUTE);
      e.pullAt = problem === 'signed_out' || problem === 'no_key' ? Infinity : Date.now() + wait;
      await db.query('update pl_google set problem=$1, message=$2 where refresh is not null', [problem, message]);
      if (problem !== account.problem || message !== account.message) tell(db, { meta: true });
    }
  } finally {
    if (mine) await (lock as PoolClient).query('select pg_advisory_unlock(7202)').catch(() => {});
    lock.release();
    if (e.doing) { e.doing = null; tell(db, { google: true }); }
  }
}

const say = (db: Pool, e: Engine, doing: string) => { e.doing = doing; tell(db, { google: true }); };

async function fetchNews(db: Pool, e: Engine, google: Google, list: boolean, everything: boolean, email: string | null) {
  if (list) {
    if (everything) say(db, e, 'Looking for your calendars');
    if ((await pullCalendars(db, google, email)).changed) tell(db, { meta: true, events: true, by: 'google' });
  }
  for (const cal of await linked(db)) {
    if (e.stop.signal.aborted) return;
    if (!cal.writable && !everything && cal.synced_at && Date.now() - +cal.synced_at < READ) continue;
    if (everything || !cal.synced_at) say(db, e, `Reading “${cal.name}”`);
    try { if (await pull(db, google, cal)) tell(db, { events: true, by: 'google' }); } catch (x) {
      if (!(x instanceof GoogleError) || x.problem !== 'gone') throw x;
      await db.query('update pl_google set listed_at=null'); // it is no longer there: look at the list again
    }
  }
}

/* ---------- for the screens ---------- */

export async function statusOf(db: Pool) {
  const a = await readAccount(db), e = engines.get(db);
  if (!a) return { client: null, connected: false, email: null, synced_at: null, problem: null, message: null, doing: null, waiting: 0, refused: [] };
  const { rows: refused } = await db.query(
    `select coalesce(e.series_id, e.id) event, e.title, e.google_error message from pl_event e where e.google_error is not null and e.deleted_at is null order by e.id desc limit 20`);
  return {
    client: a.client ? { project: a.client.project } : null, connected: Boolean(a.client && a.refresh), email: a.email, synced_at: a.synced_at,
    problem: a.problem, message: a.message, doing: e?.doing ?? null, waiting: a.refresh ? await waiting(db) : 0, refused,
  };
}
