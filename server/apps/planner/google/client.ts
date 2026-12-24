import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { config } from '../../../config.ts';
import { openHere, sealHere } from '../../../crypto.ts';
import { HttpError, storable } from '../../../http.ts';

/** Talks to Google: signing in, and asking the Calendar API politely. */
const fake = config.googleUrl;
export const urls = {
  auth: fake ? `${fake}/auth` : 'https://accounts.google.com/o/oauth2/v2/auth',
  token: fake ? `${fake}/token` : 'https://oauth2.googleapis.com/token',
  revoke: fake ? `${fake}/revoke` : 'https://oauth2.googleapis.com/revoke',
  calendar: fake ? `${fake}/calendar/v3` : 'https://www.googleapis.com/calendar/v3',
};
const scope = (name: string) => `https://www.googleapis.com/auth/${name}`;
/** To read and change events, and to see which calendars there are. */
export const NEEDED = [scope('calendar.events'), scope('calendar.calendarlist.readonly')];

/**
 * offline: no way to Google now. signed_out: somebody has to sign in again. no_key: Google has deleted the key PA was given. api_off: the Calendar API is not turned on for this PA.
 * busy: Google asks to slow down. The others are about one request: stale (changed there since), gone, exists, refused.
 */
export type Problem = 'offline' | 'signed_out' | 'no_key' | 'api_off' | 'busy' | 'stale' | 'gone' | 'exists' | 'refused';
export class GoogleError extends Error {
  problem: Problem;
  constructor(problem: Problem, message: string) { super(message); this.problem = problem; }
}
/** These end a whole round; the rest only concern one event. */
export const endsRound = (e: unknown) => !(e instanceof GoogleError) || ['offline', 'signed_out', 'no_key', 'api_off', 'busy'].includes(e.problem);

/* ---------- the key file and the account ---------- */

export type Client = { id: string; secret: string; project: string };
const keyFile = z.object({ installed: z.object({ client_id: z.string().regex(/^[\w.-]+\.apps\.googleusercontent\.com$/), client_secret: z.string().min(5).max(200).default(''), project_id: z.string().regex(/^[\w:.-]{1,100}$/).default('') }) });
/** Reads the file that Google offers for download after creating a client. */
export function readClient(body: unknown): Client {
  if (body && typeof body === 'object' && 'web' in body) throw new HttpError(400, 'This file is for a website. In Google, create a client of the type “Desktop app” and use its file.');
  const read = keyFile.safeParse(body);
  if (!read.success) throw new HttpError(400, 'This is not the file from Google. Its name begins with “client_secret”.');
  const { client_id, client_secret, project_id } = read.data.installed;
  return { id: client_id, secret: client_secret, project: project_id };
}
export type Account = { client: Client | null; refresh: string | null; email: string | null; scopes: string[]; listed_at: Date | null; synced_at: Date | null; problem: string | null; message: string | null };
export async function readAccount(db: Pool): Promise<Account | null> {
  const { rows: [r] } = await db.query('select * from pl_google');
  if (!r) return null;
  const client = openHere(r.client);
  return { ...r, client: client === null ? null : JSON.parse(client), refresh: r.refresh === null ? null : openHere(r.refresh), scopes: r.scopes.split(' ').filter(Boolean) };
}
export async function saveClient(db: Pool, client: Client) {
  const same = (await readAccount(db))?.client?.id === client.id;
  await db.query(`insert into pl_google(client) values ($1) on conflict (one) do update set client=excluded.client, ${same ? '' : 'refresh=null, '}problem=null, message=null`, [sealHere(JSON.stringify(client))]);
}

/* ---------- signing in ---------- */

export type Visit = { db: Pool; verifier: string; back: string; until: number };
const visits = new Map<string, Visit>();
const base64url = (b: Buffer) => b.toString('base64url');

/** Where to send somebody to say yes. Google brings them back to `back` with a code. */
export function signInUrl(db: Pool, client: Client, back: string, email: string | null): string {
  for (const [k, v] of visits) if (v.until < Date.now()) visits.delete(k);
  const state = base64url(randomBytes(32)), verifier = base64url(randomBytes(48));
  visits.set(state, { db, verifier, back, until: Date.now() + 15 * 60_000 });
  const q = new URLSearchParams({
    client_id: client.id, redirect_uri: back, response_type: 'code', scope: NEEDED.join(' '), state,
    code_challenge: base64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', ...(email ? { login_hint: email } : {}),
  });
  return `${urls.auth}?${q}`;
}
/** Each visit counts once, and only for a while. */
export function visitOf(state: string): Visit | null {
  const v = visits.get(state);
  visits.delete(state);
  return v && v.until >= Date.now() ? v : null;
}

type Tokens = { access_token: string; expires_in: number; refresh_token?: string; scope?: string };
async function askForTokens(client: Client, more: Record<string, string>): Promise<Tokens> {
  const r = await reach(urls.token, { method: 'POST', body: new URLSearchParams({ client_id: client.id, ...(client.secret ? { client_secret: client.secret } : {}), ...more }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok) return d;
  if (r.status >= 500 || r.status === 429) throw new GoogleError('busy', 'Google is busy at the moment');
  if (d.error === 'invalid_client' || d.error === 'unauthorized_client' || d.error === 'deleted_client') throw new GoogleError('no_key', 'Google no longer knows the key you gave PA. Please make a new one.');
  throw new GoogleError('signed_out', 'Google asks you to sign in again');
}
export async function finishVisit(v: Visit, client: Client, code: string) {
  const t = await askForTokens(client, { grant_type: 'authorization_code', code, code_verifier: v.verifier, redirect_uri: v.back });
  return { refresh: t.refresh_token ?? null, scopes: (t.scope ?? '').split(' ').filter(Boolean), access: t.access_token, seconds: t.expires_in };
}
/** Google forgets that PA may see anything. */
export const revoke = (refresh: string) => reach(urls.revoke, { method: 'POST', body: new URLSearchParams({ token: refresh }) }).then(() => {}, () => {});

/* ---------- requests ---------- */

async function reach(url: string, o: RequestInit, stop?: AbortSignal): Promise<Response> {
  const late = AbortSignal.timeout(30_000);
  try { return await fetch(url, { ...o, redirect: 'error', signal: stop ? AbortSignal.any([stop, late]) : late }); } catch { throw new GoogleError('offline', 'Google cannot be reached'); }
}
const pause = (ms: number, stop?: AbortSignal) => new Promise<void>((go) => { const t = setTimeout(go, ms); stop?.addEventListener('abort', () => { clearTimeout(t); go(); }, { once: true }); });

type Ask = { query?: Record<string, string | number | boolean | undefined>; body?: unknown; etag?: string | null };
export type Google = { get: <T>(path: string, query?: Ask['query']) => Promise<T>; send: <T>(method: string, path: string, o?: Ask) => Promise<T> };

/** One signed-in account. The short-lived pass is kept in memory only and renewed when it runs out. */
export function connect(client: Client, refresh: string, stop?: AbortSignal, pass?: { access: string; seconds: number }): Google {
  let access = pass?.access ?? '', until = pass ? Date.now() + (pass.seconds - 120) * 1000 : 0;
  async function renew() {
    const t = await askForTokens(client, { grant_type: 'refresh_token', refresh_token: refresh });
    access = t.access_token; until = Date.now() + (t.expires_in - 120) * 1000;
  }
  async function send<T>(method: string, path: string, { query = {}, body, etag }: Ask = {}): Promise<T> {
    const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    for (let turn = 0, renewed = false; ; turn++) {
      if (until < Date.now()) await renew();
      const r = await reach(`${urls.calendar}${path}${q.size ? `?${q}` : ''}`, {
        method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { authorization: `Bearer ${access}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(etag ? { 'if-match': etag } : {}) },
      }, stop);
      if (r.ok) return (r.status === 204 ? undefined : await r.text().then((t) => JSON.parse(t, storable)).catch(() => { throw new GoogleError('offline', 'Google cannot be reached'); })) as T;
      const said = (await r.json().catch(() => ({})))?.error ?? {}, reason: string = said.errors?.[0]?.reason ?? said.details?.find?.((d: { reason?: string }) => d.reason)?.reason ?? '';
      if (r.status === 401 && !renewed) { renewed = true; until = 0; continue; }
      if (r.status === 401) throw new GoogleError('signed_out', 'Google asks you to sign in again');
      const slow = r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit|quota/i.test(reason));
      if (slow && turn < 4 && !stop?.aborted) { await pause(fake ? 5 : Math.min(2 ** turn * 1000 + Math.random() * 1000, 32_000), stop); continue; }
      if (slow) throw new GoogleError('busy', 'Google is busy at the moment');
      if (r.status === 403 && (/accessNotConfigured|SERVICE_DISABLED/.test(reason) || said.details?.some?.((d: { reason?: string }) => d.reason === 'SERVICE_DISABLED'))) throw new GoogleError('api_off', 'The Google Calendar API is not turned on yet');
      if (r.status === 403 && /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(reason)) throw new GoogleError('signed_out', 'PA may not see your calendar. Please sign in again and tick every box.');
      if (r.status === 412) throw new GoogleError('stale', 'This was changed in Google in the meantime');
      if (r.status === 404 || r.status === 410) throw new GoogleError('gone', 'Google no longer has this');
      if (r.status === 409) throw new GoogleError('exists', 'Google has this already');
      throw new GoogleError('refused', /forbiddenForNonOrganizer/.test(reason) ? 'Only the person who made this event can change it' : said.message ? `Google answered: “${String(said.message).slice(0, 300).replace(/\.$/, '')}”` : `Google answered with error ${r.status}`);
    }
  }
  return { send, get: (path, query) => send('GET', path, { query }) };
}
