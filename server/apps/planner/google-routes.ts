import { type Request, type Response, Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { sealHere } from '../../crypto.ts';
import { transaction } from '../../db.ts';
import { HttpError } from '../../http.ts';
import type { Row } from './events.ts';
import { timing } from './events.ts';
import { connect, finishVisit, type Google, GoogleError, NEEDED, readAccount, readClient, revoke, saveClient, signInUrl, type Visit, visitOf } from './google/client.ts';
import { calendarFrom, columnsOf, type GCalendar } from './google/convert.ts';
import { listCalendars, mayChange, set } from './google/pull.ts';
import { startSync, statusOf, stopSync, syncNow } from './google/sync.ts';
import { tell } from './live.ts';

export const googleRouter = Router();

async function wayTo(db: Pool): Promise<Google> {
  const a = await readAccount(db);
  if (!a?.client || !a.refresh) throw new HttpError(409, 'Google Calendar is not connected');
  return connect(a.client, a.refresh);
}
/** What Google says, for the person who asked. */
const asked = async <T>(run: () => Promise<T>): Promise<T> => { try { return await run(); } catch (e) { throw e instanceof GoogleError ? new HttpError(502, e.message) : e; } };

googleRouter.get('/google', async (req, res) => { res.json(await statusOf(req.db)); });

googleRouter.put('/google/client', async (req, res) => {
  await saveClient(req.db, readClient(req.body));
  tell(req.db, { meta: true });
  res.json(await statusOf(req.db));
});

/** Google brings people back to this computer, so they have to be at it. */
googleRouter.post('/google/sign-in', async (req, res) => {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)) throw new HttpError(409, 'Please do this on the computer that PA runs on');
  const a = await readAccount(req.db);
  if (!a?.client) throw new HttpError(409, 'Add the file from Google first');
  res.json({ url: signInUrl(req.db, a.client, `http://127.0.0.1:${req.socket.localPort}`, a.email) });
});

googleRouter.post('/google/sync', async (req, res) => {
  const { quick } = z.object({ quick: z.boolean().default(false) }).strict().parse(req.body ?? {});
  await syncNow(req.db, !quick);
  res.json(await statusOf(req.db));
});

/** Every calendar of the account, and whether PA shows it. */
googleRouter.get('/google/calendars', async (req, res) => {
  const all = await asked(async () => listCalendars(await wayTo(req.db)));
  const { rows } = await req.db.query('select google_id, sync from pl_google_calendar');
  const on = new Map(rows.map((r) => [r.google_id, r.sync]));
  res.json(all.map((g) => ({ id: g.id, name: calendarFrom(g).name, color: calendarFrom(g).color, primary: Boolean(g.primary), writable: mayChange(g), sync: on.get(g.id) ?? false }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || Number(b.writable) - Number(a.writable) || a.name.localeCompare(b.name)));
});
googleRouter.patch('/google/calendars', async (req, res) => {
  const { id, sync } = z.object({ id: z.string().min(1).max(500), sync: z.boolean() }).strict().parse(req.body);
  const { rows: [cal] } = await req.db.query('select id from pl_calendar where google_id=$1', [id]);
  if (!sync && cal) {
    await syncNow(req.db); // what was changed here goes to Google first
    const { rows: [left] } = await req.db.query('select count(*)::int n from pl_event where calendar_id=$1 and version is distinct from sent', [cal.id]);
    if (left.n) throw new HttpError(409, 'Some changes in this calendar have not reached Google yet. Please try again in a minute.');
    await keepOne(req.db, cal.id);
  }
  await transaction(req.db, async (c) => {
    await c.query('insert into pl_google_calendar values ($1,$2) on conflict (google_id) do update set sync=excluded.sync', [id, sync]);
    if (!sync) await c.query('delete from pl_calendar where google_id=$1', [id]);
  });
  tell(req.db, { meta: true, events: true, by: 'google' });
  if (sync) await syncNow(req.db);
  res.json(await statusOf(req.db));
});

/** `keep`: PA goes on with a copy of its own. Nothing changes in Google. */
googleRouter.post('/google/disconnect', async (req, res) => {
  const { keep } = z.object({ keep: z.boolean() }).strict().parse(req.body);
  const a = await readAccount(req.db);
  await stopSync(req.db);
  try {
    await transaction(req.db, async (c) => {
      if (keep) {
        await c.query(`delete from pl_event where deleted_at is not null and calendar_id in (select id from pl_calendar where google_id is not null)`);
        await c.query('update pl_event set google_id=null, google_home=null, google_etag=null, google_base=null, google_info=null, google_error=null, sent=null where google_id is not null or google_error is not null');
        await c.query('update pl_calendar set google_id=null, google_base=null, sync_token=null, synced_at=null, writable=true where google_id is not null');
      } else await c.query('delete from pl_calendar where google_id is not null');
      await c.query(`insert into pl_calendar(name, color) select 'Personal', '#257de0' where not exists (select 1 from pl_calendar where writable)`);
      await c.query('delete from pl_google_calendar');
      await c.query(`update pl_google set refresh=null, scopes='', email=null, listed_at=null, synced_at=null, problem=null, message=null`);
    });
  } finally { startSync(req.db); }
  if (a?.refresh) await revoke(a.refresh);
  tell(req.db, { meta: true, events: true, by: 'google' });
  res.json({ ok: true });
});

/* ---------- changes that Google did not take ---------- */

const refused = z.object({ event: z.number().int().positive() }).strict();
googleRouter.post('/google/retry', async (req, res) => {
  await req.db.query('update pl_event set google_error=null, sent=null where (id=$1 or series_id=$1) and google_error is not null', [refused.parse(req.body).event]);
  tell(req.db, { events: true });
  res.json({ ok: true });
});
/** Forgets the change, and shows the event as Google has it. */
googleRouter.post('/google/revert', async (req, res) => {
  const { event } = refused.parse(req.body);
  await transaction(req.db, async (c) => {
    const { rows } = await c.query<Row>('select * from pl_event where (id=$1 or series_id=$1) and google_error is not null for update', [event]);
    if (!rows.length) throw new HttpError(404, 'This has been settled already');
    for (const r of rows) {
      if (!r.google_base) throw new HttpError(409, 'Google does not have this event. You can delete it, or move it to another calendar.');
      const { content, series } = columnsOf(r.google_base, r.time_zone);
      await set(c, r.id, { ...content, ...timing(series), google_error: null, deleted_at: null, version: r.version + 1, sent: r.version + 1, changed_at: new Date() });
    }
  });
  tell(req.db, { events: true, by: 'google' });
  res.json({ ok: true });
});

export async function keepOne(db: Pool, id: number) {
  const { rows } = await db.query('select id from pl_calendar where writable');
  if (rows.length && rows.every((r) => r.id === id)) throw new HttpError(409, 'Keep at least one calendar');
}

/* ---------- coming back from Google ---------- */

/** Google sends the browser to PA's address with a code. Nobody is signed in there, but the address holds a secret that PA gave out a moment ago. */
export const outside = Router();
outside.get('/', async (req: Request, res: Response, next) => {
  const { state, code, error } = req.query;
  if (typeof state !== 'string' || (typeof code !== 'string' && typeof error !== 'string')) { next(); return; }
  const visit = visitOf(state);
  if (!visit) { page(res, 400, 'This link has been used already', 'Go back to PA and choose “Sign in with Google” again.'); return; }
  if (typeof code !== 'string') {
    page(res, 200, 'Nothing was connected', error === 'access_denied' ? 'You did not let PA see your calendar. You can try again in PA at any time.' : `Google answered “${String(error).slice(0, 100)}”. Please try again in PA.`);
    return;
  }
  try {
    const email = await arrive(visit, code);
    page(res, 200, 'Google Calendar is connected', `${email ? `PA now works with ${email}. ` : ''}You can close this tab and go back to PA.`);
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
    page(res, 200, 'Nothing was connected', `${e.message}${/[.!?]$/.test(e.message) ? '' : '.'} You can try again in PA.`);
  }
});

async function arrive(v: Visit, code: string): Promise<string | null> {
  const a = await readAccount(v.db);
  if (!a?.client) throw new GoogleError('refused', 'PA no longer has the file from Google');
  const t = await finishVisit(v, a.client, code);
  if (!t.refresh || NEEDED.some((s) => !t.scopes.includes(s))) throw new GoogleError('refused', 'PA needs both permissions: please tick every box in Google');
  let email: string | null = null;
  try { email = (await connect(a.client, t.refresh, undefined, { access: t.access, seconds: t.seconds }).get<GCalendar>('/users/me/calendarList/primary')).id; } catch (e) {
    if (!(e instanceof GoogleError) || e.problem !== 'api_off') throw e; // PA says so on its own screen
  }
  if (a.email && email && a.email !== email) {
    await revoke(t.refresh);
    throw new GoogleError('refused', `This is ${email}, but PA works with ${a.email}. To change the account, disconnect in PA first`);
  }
  await v.db.query('update pl_google set refresh=$1, scopes=$2, problem=null, message=null', [sealHere(t.refresh), t.scopes.join(' ')]);
  void syncNow(v.db);
  tell(v.db, { meta: true });
  return email;
}

const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
function page(res: Response, status: number, title: string, text: string) {
  res.status(status).set('Cache-Control', 'no-store').type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(title)} · PA</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 -apple-system,system-ui,sans-serif;background:light-dark(#f8f8f8,#0f0f0f);color:light-dark(#171717,#f0f0f0)}main{max-width:22rem;margin:1rem;padding:2rem;border-radius:12px;background:light-dark(#fff,#1c1c1c);box-shadow:0 1px 4px #0002;text-align:center}h1{font-size:18px;margin:0 0 .5rem}p{margin:0;color:light-dark(#525252,#a8a8a8)}</style>
<main><h1>${safe(title)}</h1><p>${safe(text)}</p></main></html>`);
}
