// A stand-in for Google Calendar, made after its documentation. It keeps everything in memory.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GCalendar, GEvent, GTime } from '../apps/planner/google/convert.ts';

type Kept = GEvent & { seq: number };
type Cal = GCalendar & { events: Map<string, Kept> };
class Refusal extends Error { status: number; reason: string; constructor(status: number, reason: string, message = reason) { super(message); this.status = status; this.reason = reason; } }

const { DAY, dateOf, dayOf } = await import('../../shared/days.ts');
const { occurrences } = await import('../apps/planner/series.ts');
const { wall } = await import('../apps/planner/zone.ts');
const { wordsOf } = await import('../apps/planner/google/convert.ts');

export const google = {
  url: '', calendars: new Map<string, Cal>(),
  /** What Google does with changed occurrences when their series moves: it drops them without a word, or it keeps those that still fit. */
  onMove: 'drop' as 'drop' | 'keep',
  pageSize: 4, requests: [] as string[],
  /** The next answers, instead of the real ones. Without a status, the line breaks: before the request was heard, or `after` it was done. */
  failures: [] as { status: number; reason: string; match?: RegExp; after?: boolean }[],
  offline: false, signedOut: false, deletedKey: '', oldestToken: 0, scopes: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  email: 'someone@example.com', revoked: [] as string[], mails: [] as string[],
};
let seq = 1, ticks = 0;
const passes = new Set<string>(), codes = new Map<string, { challenge: string; back: string }>(), refreshes = new Set<string>();

export function calendar(id: string, more: Partial<GCalendar> = {}): Cal {
  const cal: Cal = { id, summary: id, backgroundColor: '#0b8043', accessRole: 'owner', selected: true, timeZone: 'Asia/Kolkata', defaultReminders: [{ method: 'popup', minutes: 30 }], ...more, events: new Map() };
  google.calendars.set(id, cal);
  return cal;
}
/** Somebody says yes on Google's page. Gives the address the browser is sent to. */
export function consent(url: string, email = google.email): string {
  const q = new URL(url).searchParams, code = randomBytes(8).toString('hex');
  if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || q.get('access_type') !== 'offline') throw new Error('Google would not accept this address');
  google.email = email;
  codes.set(code, { challenge: q.get('code_challenge')!, back: q.get('redirect_uri')! });
  return `${q.get('redirect_uri')}/?${new URLSearchParams({ state: q.get('state')!, code, scope: google.scopes })}`;
}

/* ---------- times ---------- */

const ms = (t: GTime) => (t.date ? dayOf(t.date) * DAY : Date.parse(t.dateTime!));
/** Google writes moments on the clock of the calendar. */
function clock(at: number, zone: string) {
  const off = (wall(at, zone) - at) / 60_000, p = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(at + off * 60_000).toISOString().slice(0, 19)}${off ? `${off < 0 ? '-' : '+'}${p(Math.abs(off) / 60)}:${p(Math.abs(off) % 60)}` : 'Z'}`;
}
const timeAt = (at: number, like: GTime): GTime => (like.date ? { date: dateOf(at / DAY) } : { dateTime: clock(at, 'Asia/Kolkata'), timeZone: like.timeZone! });
const stamp = (at: number, like: GTime) => (like.date ? dateOf(at / DAY).replaceAll('-', '') : new Date(at).toISOString().replace(/[-:]|\.\d+/g, ''));
export const seriesOfG = (e: GEvent) => {
  const lines = e.recurrence ?? [], first = lines.findIndex((l) => l.startsWith('RRULE:'));
  return { allDay: Boolean(e.start!.date), start: ms(e.start!), end: ms(e.end!), zone: e.start!.timeZone ?? 'UTC', rule: first < 0 ? null : lines[first].slice(6), dates: lines.filter((_, i) => i !== first) };
};
const planned = (e: GEvent, at: number) => occurrences(seriesOfG(e), at, at + 1).includes(at);

function check(e: GEvent) {
  const { start: s, end: t } = e;
  if (!s || !t) throw new Refusal(400, 'required', 'Missing start or end time.');
  if (Boolean(s.date) === Boolean(s.dateTime) || Boolean(t.date) === Boolean(t.dateTime) || Boolean(s.date) !== Boolean(t.date)) throw new Refusal(400, 'invalid', 'Invalid start or end time.');
  if (!(ms(t) >= ms(s)) || (s.date && ms(t) === ms(s))) throw new Refusal(400, 'timeRangeEmpty', 'The specified time range is empty.');
  if (e.recurrence?.length) {
    if (!s.date && (!s.timeZone || !t.timeZone)) throw new Refusal(400, 'required', 'Missing time zone definition for start time.');
    for (const l of e.recurrence) if (!/^(RRULE|EXRULE|RDATE|EXDATE)[:;]/.test(l) || (/COUNT/.test(l) && /UNTIL/.test(l))) throw new Refusal(400, 'invalid', 'Invalid recurrence rule.');
    if (s.date && e.recurrence.some((l) => /UNTIL=\d{8}T/.test(l))) throw new Refusal(400, 'invalid', 'Invalid recurrence rule.');
    if (!s.date && e.recurrence.some((l) => /UNTIL=\d{8}(;|$)/.test(l))) throw new Refusal(400, 'invalid', 'Invalid recurrence rule.');
  }
  if ((e.reminders?.overrides?.length ?? 0) > 5 || (e.reminders?.useDefault && e.reminders.overrides?.length)) throw new Refusal(400, 'cannotUseDefaultRemindersAndSpecifyOverride', 'Cannot specify both default reminders and overrides at the same time.');
  if (e.colorId !== undefined && !/^([1-9]|1[01])$/.test(e.colorId)) throw new Refusal(400, 'invalid', 'Invalid color');
}

/* ---------- changing things, for PA's requests and for somebody using Google ---------- */

const find = (id: string) => { const c = google.calendars.get(id === 'primary' ? google.email : id); if (!c) throw new Refusal(404, 'notFound', 'Not Found'); return c; };
function keep(cal: Cal, e: GEvent, quiet = false): Kept {
  check(e);
  const kept = JSON.parse(JSON.stringify({ ...e, summary: e.summary?.trim(), etag: `"${++ticks}"`, updated: quiet ? e.updated : new Date().toISOString(), seq: ++seq })) as Kept;
  for (const k of ['start', 'end'] as const) if (kept[k]?.dateTime) kept[k] = timeAt(ms(kept[k]!), { timeZone: kept[k]!.timeZone ?? cal.timeZone });
  cal.events.set(e.id, kept);
  return kept;
}
/** An occurrence as it would be if nobody had touched it. */
function virtual(cal: Cal, id: string): GEvent | null {
  const [, series, at] = /^(.*)_(\d{8}(?:T\d{6}Z)?)$/.exec(id) ?? [], master = series ? cal.events.get(series) : undefined;
  if (!master?.recurrence || master.status === 'cancelled' || (at.length === 8) !== Boolean(master.start!.date)) return null;
  const start = at.length === 8 ? dayOf(at.replace(/(....)(..)(..)/, '$1-$2-$3')) * DAY : Date.parse(at.replace(/(....)(..)(..)T(..)(..)(..)Z/, '$1-$2-$3T$4:$5:$6Z'));
  if (!planned(master, start)) return null;
  const { recurrence: _, seq: _s, ...rest } = master;
  return { ...rest, id, recurringEventId: series, originalStartTime: timeAt(start, master.start!), start: timeAt(start, master.start!), end: timeAt(start + ms(master.end!) - ms(master.start!), master.end!) };
}
export function read(calendarId: string, id: string): GEvent {
  const cal = find(calendarId), e = cal.events.get(id) ?? virtual(cal, id);
  if (!e) throw new Refusal(404, 'notFound', 'Not Found');
  return e;
}
export function insert(calendarId: string, body: Partial<GEvent>): GEvent {
  const cal = find(calendarId), id = body.id ?? randomBytes(13).toString('hex');
  if (!/^[a-v0-9]{5,1024}$/.test(id)) throw new Refusal(400, 'invalid', 'Invalid resource id value.');
  if ([...google.calendars.values()].some((c) => c.events.has(id))) throw new Refusal(409, 'duplicate', 'The requested identifier already exists.');
  return keep(cal, { status: 'confirmed', eventType: 'default', reminders: { useDefault: true }, ...drop(body), id, iCalUID: `${id}@google.com`, htmlLink: `https://www.google.com/calendar/event?eid=${id}`, organizer: { self: true } } as GEvent);
}
/** null takes something away, everything else replaces what was there. */
const drop = (o: object): object => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) ? drop(v) : v]));
const mix = (a: Record<string, any>, b: Record<string, any>): Record<string, any> =>
  drop(Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, k in b ? (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] ? mix(a[k], b[k]) : b[k]) : a[k]])));

export function patch(calendarId: string, id: string, body: Record<string, unknown>, ifMatch?: string): GEvent {
  const cal = find(calendarId), old = read(calendarId, id);
  if (ifMatch && ifMatch !== old.etag) throw new Refusal(412, 'conditionNotMet', 'Precondition Failed');
  if (old.status === 'cancelled' && body.status !== 'confirmed') throw new Refusal(410, 'deleted', 'Resource has been deleted');
  if (old.organizer && !old.organizer.self && Object.keys(body).some((k) => !['colorId', 'reminders', 'transparency', 'status'].includes(k))) throw new Refusal(403, 'forbiddenForNonOrganizer', 'Shared properties can only be changed by the organizer of the event.');
  const full = old.status === 'cancelled' && old.recurringEventId ? { ...virtual(cal, id)!, ...{ start: old.start, end: old.end } } : old;
  const next = mix(full, body) as GEvent, quiet = Object.keys(body).every((k) => k === 'reminders');
  if (old.recurringEventId && next.recurrence) throw new Refusal(400, 'invalid', 'An occurrence cannot repeat.');
  const kept = keep(cal, next, quiet);
  const same = (e: GEvent) => JSON.stringify([ms(e.start!), ms(e.end!), e.start!.timeZone, Boolean(e.start!.date), e.recurrence ?? []]);
  if (!old.recurringEventId && same(old) !== same(kept)) for (const x of [...cal.events.values()]) if (x.recurringEventId === id) {
    if (google.onMove === 'drop' || !kept.recurrence || Boolean(x.originalStartTime!.date) !== Boolean(kept.start!.date) || !planned(kept, ms(x.originalStartTime!))) cal.events.delete(x.id);
  }
  return kept;
}
export function remove(calendarId: string, id: string) {
  const cal = find(calendarId), old = read(calendarId, id);
  if (old.status === 'cancelled') throw new Refusal(410, 'deleted', 'Resource has been deleted');
  cal.events.set(id, { ...old, status: 'cancelled', etag: `"${++ticks}"`, updated: new Date().toISOString(), seq: ++seq });
  for (const x of [...cal.events.values()]) if (x.recurringEventId === id) cal.events.delete(x.id);
}
function move(from: string, id: string, to: string): GEvent {
  const a = find(from), b = find(to), e = read(from, id);
  if (e.recurringEventId) throw new Refusal(400, 'cannotChangeOrganizerOfInstance', 'Cannot change the organizer of an instance.');
  if (e.eventType !== 'default' || !e.organizer?.self) throw new Refusal(403, 'forbidden', 'This event cannot be moved.');
  for (const x of [...a.events.values()]) if (x.recurringEventId === id) { b.events.set(x.id, { ...x, seq: ++seq }); a.events.delete(x.id); }
  a.events.set(id, { ...(e as Kept), status: 'cancelled', seq: ++seq });
  const there = { ...(e as Kept), etag: `"${++ticks}"`, updated: new Date().toISOString(), seq: ++seq };
  b.events.set(id, there);
  return there;
}

/** What a calendar shows between two moments, as a list that can be compared. */
export function shown(calendarId: string, from: number, to: number): string[] {
  const cal = find(calendarId), all = [...cal.events.values()], live = all.filter((e) => e.status !== 'cancelled');
  const line = (e: GEvent, start: number, end: number) => (start < to && (end > from || start >= from) ? [lineOf({ start, end, allDay: Boolean(e.start!.date), title: e.summary ?? '', notes: e.description ? wordsOf(e.description) : null, location: e.location ?? null, color: e.colorId ? Number(e.colorId) : null, busy: e.transparency !== 'transparent',
    reminders: e.reminders?.useDefault ? null : (e.reminders?.overrides ?? []).map((o) => o.minutes) })] : []);
  return live.flatMap((e) => {
    if (!e.recurrence?.length) return line(e, ms(e.start!), ms(e.end!));
    const taken = new Set(all.filter((x) => x.recurringEventId === e.id).map((x) => ms(x.originalStartTime!))), s = seriesOfG(e);
    return occurrences(s, from, to).filter((at) => !taken.has(at)).flatMap((at) => line(e, at, at + s.end - s.start));
  }).sort();
}
export const lineOf = (e: { start: number; end: number; allDay: boolean; title: string; notes: string | null; location: string | null; color: number | null; busy: boolean; reminders: number[] | null }) =>
  [new Date(e.start).toISOString(), new Date(e.end).toISOString(), e.allDay ? 'day' : 'time', e.title, e.notes ?? '-', e.location ?? '-', e.color ?? '-', e.busy ? 'busy' : 'free', e.reminders ? e.reminders.join('+') || 'none' : 'usual'].join(' | ');

/* ---------- the addresses PA calls ---------- */

const outward = ({ seq: _, ...e }: Kept): GEvent => (e.status !== 'cancelled' ? e : { id: e.id, status: 'cancelled', etag: e.etag, ...(e.recurringEventId ? { recurringEventId: e.recurringEventId, originalStartTime: e.originalStartTime } : {}) });
function list(cal: Cal, q: URLSearchParams) {
  const token = q.get('syncToken'), since = token ? Number(token.slice(1)) : -1;
  if (token && (q.has('iCalUID') || q.has('timeMin'))) throw new Refusal(400, 'invalid', 'Sync token cannot be used with this.');
  if (token && since < google.oldestToken) throw new Refusal(410, 'fullSyncRequired', 'Sync token is no longer valid, a full sync is required.');
  const uid = q.get('iCalUID'), all = [...cal.events.values()].filter((e) => (token ? e.seq > since : (e.status !== 'cancelled' || e.recurringEventId || q.get('showDeleted') === 'true')) && (!uid || e.iCalUID === uid));
  const at = Number(q.get('pageToken') ?? 0), size = Math.min(google.pageSize, Number(q.get('maxResults') ?? 250)), more = at + size < all.length;
  return { kind: 'calendar#events', items: all.slice(at, at + size).map(outward), ...(more ? { nextPageToken: String(at + size) } : uid ? {} : { nextSyncToken: `s${seq}` }) };
}

async function answer(req: IncomingMessage, body: string): Promise<{ status: number; data?: unknown }> {
  const url = new URL(req.url!, google.url), q = url.searchParams, method = req.method!;
  if (url.pathname === '/token') {
    const f = new URLSearchParams(body), bad = (error: string) => ({ status: 400, data: { error } });
    if (!f.get('client_id')?.endsWith('.apps.googleusercontent.com') || f.get('client_secret') !== 'not-a-real-secret') return { status: 401, data: { error: 'invalid_client' } };
    if (f.get('client_id') === google.deletedKey) return { status: 401, data: { error: 'deleted_client' } };
    let refresh: string | undefined;
    if (f.get('grant_type') === 'authorization_code') {
      const c = codes.get(f.get('code') ?? '');
      codes.delete(f.get('code') ?? '');
      if (!c || c.back !== f.get('redirect_uri') || c.challenge !== createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url')) return bad('invalid_grant');
      refreshes.add(refresh = randomBytes(8).toString('hex'));
    } else if (google.signedOut || !refreshes.has(f.get('refresh_token') ?? '')) return bad('invalid_grant');
    const access = randomBytes(8).toString('hex');
    passes.add(access);
    return { status: 200, data: { access_token: access, expires_in: 3600, scope: google.scopes, token_type: 'Bearer', refresh_token: refresh } };
  }
  if (url.pathname === '/revoke') { const t = new URLSearchParams(body).get('token')!; google.revoked.push(t); refreshes.delete(t); passes.clear(); return { status: 200, data: {} }; }
  if (!passes.has((req.headers.authorization ?? '').replace('Bearer ', ''))) throw new Refusal(401, 'authError', 'Invalid Credentials');
  if (q.get('sendUpdates') !== null && q.get('sendUpdates') !== 'none') google.mails.push(`${method} ${url.pathname}`);
  const path = url.pathname.replace('/calendar/v3', '').split('/').slice(1).map(decodeURIComponent), given = body ? JSON.parse(body) : {};
  if (path[0] === 'users') {
    const all = [...google.calendars.values()].map(({ events: _, ...c }) => ({ ...c, ...(c.id === google.email ? { primary: true } : {}) }));
    if (path[3] === 'primary') return { status: 200, data: all.find((c) => c.id === google.email) };
    const at = Number(q.get('pageToken') ?? 0), more = at + google.pageSize < all.length;
    return { status: 200, data: { items: all.slice(at, at + google.pageSize), ...(more ? { nextPageToken: String(at + google.pageSize) } : {}) } };
  }
  const [, calendarId, , id, verb] = path, cal = find(calendarId);
  if (method !== 'GET' && !['owner', 'writer'].includes(cal.accessRole!)) throw new Refusal(403, 'requiredAccessLevel', 'You need to have writer access to this calendar.');
  if (!id) return { status: 200, data: method === 'GET' ? list(cal, q) : outward(insert(calendarId, given) as Kept) };
  if (verb === 'move') return { status: 200, data: outward(move(calendarId, id, q.get('destination')!) as Kept) };
  if (verb === 'instances') {
    const master = read(calendarId, id), at = Date.parse(q.get('originalStart')!.length === 10 ? `${q.get('originalStart')}T00:00:00Z` : q.get('originalStart')!), one = `${id}_${stamp(at, master.start!)}`;
    if (master.status === 'cancelled') throw new Refusal(410, 'deleted', 'Resource has been deleted');
    const e = cal.events.get(one) ?? virtual(cal, one);
    return { status: 200, data: { items: e ? [outward(e as Kept)] : [] } };
  }
  if (method === 'GET') return { status: 200, data: outward(read(calendarId, id) as Kept) };
  if (method === 'PATCH') return { status: 200, data: outward(patch(calendarId, id, given, req.headers['if-match']) as Kept) };
  if (method === 'DELETE') { remove(calendarId, id); return { status: 204 }; }
  throw new Refusal(405, 'methodNotAllowed');
}

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    const what = `${req.method} ${req.url!.split('?')[0].replace('/calendar/v3', '')}`;
    google.requests.push(what);
    if (google.offline) { req.socket.destroy(); return; }
    const send = (status: number, data?: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(data === undefined ? undefined : JSON.stringify(data)); };
    const refuse = (status: number, reason: string, message = reason) => send(status, { error: { code: status, message, errors: [{ domain: 'global', reason, message }] } });
    const i = google.failures.findIndex((x) => !x.match || x.match.test(what)), f = i < 0 ? null : google.failures.splice(i, 1)[0];
    if (f && !f.after) { if (f.status) refuse(f.status, f.reason); else req.socket.destroy(); return; }
    try {
      const a = await answer(req, body);
      if (f?.after) { req.socket.destroy(); return; } // it was done, but nobody heard
      send(a.status, a.data);
    } catch (e) { if (e instanceof Refusal) refuse(e.status, e.reason, e.message); else { console.error(e); refuse(500, 'backendError'); } }
  });
});
/** Passes run out after an hour. */
export const expirePasses = () => passes.clear();
await new Promise<void>((go) => { server.listen(0, '127.0.0.1', go); });
server.unref();
google.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
export const stopGoogle = () => { server.closeAllConnections(); server.close(); };
process.env.PA_GOOGLE_URL = google.url;
/** The kind of file Google offers for download, with made-up contents. */
export const keyFile = { installed: { client_id: '1234-made-up.apps.googleusercontent.com', client_secret: 'not-a-real-secret', project_id: 'made-up' } };
