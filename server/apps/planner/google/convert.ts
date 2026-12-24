import { isDeepStrictEqual } from 'node:util';
import { DAY, dateOf, dayOf } from '../../../../shared/days.ts';
import type { Row } from '../events.ts';
import { startOf } from '../series.ts';
import { isZone } from '../zone.ts';

/* An event as PA keeps it, and as Google writes it. Nothing here talks to anybody. */

export type GTime = { date?: string | null; dateTime?: string | null; timeZone?: string | null };
type Guest = { email?: string; displayName?: string; responseStatus?: string; self?: boolean; organizer?: boolean; resource?: boolean };
export type GEvent = {
  id: string; etag?: string; status?: string; updated?: string; summary?: string; description?: string; location?: string; colorId?: string;
  start?: GTime; end?: GTime; recurrence?: string[]; recurringEventId?: string; originalStartTime?: GTime; transparency?: string;
  reminders?: { useDefault?: boolean; overrides?: { method: string; minutes: number }[] };
  iCalUID?: string; htmlLink?: string; hangoutLink?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: Guest[]; organizer?: { self?: boolean }; guestsCanModify?: boolean; eventType?: string; locked?: boolean;
};
export type GCalendar = {
  id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; accessRole?: string; primary?: boolean; selected?: boolean; hidden?: boolean; deleted?: boolean;
  timeZone?: string; defaultReminders?: { method: string; minutes: number }[];
};

/** Dates for all-day events, the day after the last one included; moments for the others. An all-day event has no zone. */
export type Time = { allDay: boolean; start: string; end: string; zone: string | null; rule: string | null; dates: string[] };
/** What PA and Google both know about an event. */
export type Shared = { title: string; notes: string | null; location: string | null; color: number | null; busy: boolean; reminders: number[] | null; time: Time; cancelled: boolean };
/** How Google last had an event. For an occurrence: its planned start there, and whether PA has to look again before it relies on this. */
export type Base = Shared & { origin?: string; unsure?: boolean };
/** What only Google knows. `locked`: PA may not change it. */
export type Info = {
  uid?: string; link?: string; call?: string; locked?: boolean; answer?: string; emails?: number[];
  guests?: { name: string; email: string; answer: string; me?: true; host?: true }[];
};

const plain = (at: number) => new Date(at).toISOString().replace(/\.\d+/, '');
export const timeOf = (allDay: boolean, start: number, end: number, zone: string, rule: string | null = null, dates: string[] = []): Time =>
  (allDay ? { allDay, start: dateOf(start / DAY), end: dateOf(end / DAY), zone: null, rule, dates } : { allDay, start: plain(start), end: plain(end), zone, rule, dates });
export const sharedOf = (r: Row): Shared => ({
  title: r.title, notes: r.notes, location: r.location, color: r.color, busy: r.busy, reminders: r.reminders, cancelled: r.cancelled,
  time: timeOf(r.all_day, +r.starts, +r.ends, r.time_zone, r.rule, r.dates),
});
/** An occurrence that nobody has changed. */
export function plannedAt(series: Shared, origin: string): Shared {
  const { allDay, start, end, zone } = series.time, at = startOf(origin);
  return { ...series, cancelled: false, time: timeOf(allDay, at, at + startOf(end) - startOf(start), zone ?? 'UTC') };
}

/* ---------- from Google ---------- */

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Google's notes may be formatted. PA shows their words. */
export function wordsOf(text: string): string {
  if (!/<\/?(?:a|b|i|u|p|s|br|hr|ul|ol|li|div|span|strong|em|h\d|table|tr|td|html-blob|pre|font|wbr)\b[^>]*>/i.test(text)) return text;
  return text
    .replace(/\r?\n/g, ' ').replace(/<(?:br|hr)\b[^>]*>/gi, '\n').replace(/<li\b[^>]*>/gi, '\n• ').replace(/<\/(?:p|div|ul|ol|h\d|tr|pre)>/gi, '\n').replace(/<\/td>/gi, ' ')
    .replace(/<a\b[^>]*?href\s*=\s*["']?([^"'>\s]+)["']?[^>]*>(.*?)<\/a>/gis, (_, url: string, name: string) => { const said = name.replace(/<[^>]+>/g, '').trim(); return !said || said === url || url.replace(/^(?:mailto:|https?:\/\/)/, '').replace(/\/$/, '') === said ? said || url : `${said} (${url})`; })
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (all, dec, hex, name) => { const n = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0; return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : entities[String(name).toLowerCase()] ?? all; })
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const popups = (list: { method: string; minutes: number }[] = []) => [...new Set(list.filter((o) => o.method === 'popup').map((o) => o.minutes))].sort((a, b) => a - b);
export const originOf = (t: GTime) => (t.date ? t.date : plain(Date.parse(t.dateTime!)));

export function fromGoogle(g: GEvent, zone: string): Shared {
  const lines = g.recurrence ?? [], first = lines.findIndex((l) => /^RRULE:/i.test(l));
  const rule = first < 0 ? null : lines[first].slice(6), dates = lines.filter((_, i) => i !== first);
  const s = g.start ?? {}, e = g.end ?? s, own = s.timeZone && isZone(s.timeZone) ? s.timeZone : zone;
  const start = s.date ? dayOf(s.date) * DAY : Date.parse(s.dateTime ?? ''), end = e.date ? dayOf(e.date) * DAY : Date.parse(e.dateTime ?? '');
  const color = Number(g.colorId);
  return {
    title: g.summary ?? '', notes: (g.description && wordsOf(g.description)) || null, location: g.location || null,
    color: Number.isInteger(color) && color >= 1 && color <= 11 ? color : null, busy: g.transparency !== 'transparent',
    reminders: g.reminders && !g.reminders.useDefault ? popups(g.reminders.overrides) : null, cancelled: g.status === 'cancelled',
    time: timeOf(Boolean(s.date), start, Math.max(end || 0, start + (s.date ? DAY : 0)), own, rule, dates),
  };
}
/** One occurrence of a series. A deleted one comes without its contents. */
export function occurrenceOf(g: GEvent, zone: string, planned: Shared): Shared {
  if (g.status === 'cancelled') return { ...planned, cancelled: true };
  const e = fromGoogle(g, zone);
  return { ...e, time: { ...e.time, rule: null, dates: [] } };
}
export function infoOf(g: GEvent): Info {
  const guests = (g.attendees ?? []).filter((a) => !a.resource && a.email), me = guests.find((a) => a.self);
  const info: Info = {
    uid: g.iCalUID, link: g.htmlLink, answer: me?.responseStatus,
    call: [g.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri, g.hangoutLink].find((u) => /^https?:\/\//.test(u ?? '')), // others write this, so nothing but a web address is let in
    // Somebody else's event, or one that Google makes itself, such as a birthday.
    locked: g.locked || (g.eventType ?? 'default') !== 'default' || (g.organizer !== undefined && !g.organizer.self && !g.guestsCanModify) || undefined,
    guests: guests.length ? guests.slice(0, 100).map((a) => ({ name: a.displayName || a.email!, email: a.email!, answer: a.responseStatus ?? 'needsAction', ...(a.self ? { me: true as const } : {}), ...(a.organizer ? { host: true as const } : {}) })) : undefined,
    emails: g.reminders?.overrides?.some((o) => o.method === 'email') ? g.reminders.overrides.filter((o) => o.method === 'email').map((o) => o.minutes) : undefined,
  };
  return JSON.parse(JSON.stringify(info)); // without what is undefined
}
export const calendarFrom = (g: GCalendar) => ({
  name: (g.summaryOverride || g.summary || g.id).slice(0, 100), color: /^#[0-9a-f]{6}$/i.test(g.backgroundColor ?? '') ? g.backgroundColor!.toLowerCase() : '#257de0', reminders: popups(g.defaultReminders).slice(0, 5),
});

/* ---------- to Google ---------- */

export type Field = Exclude<keyof Shared, 'cancelled'>;
const FIELDS: Field[] = ['title', 'notes', 'location', 'color', 'busy', 'reminders', 'time'];
export const differs = (a: Shared, b: Shared) => FIELDS.filter((f) => !isDeepStrictEqual(a[f], b[f]));
export const same = (a: Shared, b: Shared) => a.cancelled === b.cancelled && (a.cancelled || !differs(a, b).length);

/** The parts of an event Google should have. In a change, null takes something away. */
export function toGoogle(e: Shared, fields: Field[], { change, once, emails = [] }: { change: boolean; once?: boolean; emails?: number[] }) {
  const { allDay, zone, start, end, rule, dates } = e.time, none = change ? null : undefined;
  const at = (v: string): GTime => (allDay ? { date: v, dateTime: none, timeZone: none } : { dateTime: v, timeZone: zone, date: none });
  const parts: Record<Field, () => object> = {
    title: () => ({ summary: e.title }), notes: () => ({ description: e.notes ?? none }), location: () => ({ location: e.location ?? none }),
    color: () => ({ colorId: e.color === null ? none : String(e.color) }), busy: () => ({ transparency: e.busy ? 'opaque' : 'transparent' }),
    reminders: () => ({ reminders: e.reminders === null ? { useDefault: true, ...(change ? { overrides: null } : {}) } : { useDefault: false, overrides: [...e.reminders.map((minutes) => ({ method: 'popup', minutes })), ...emails.map((minutes) => ({ method: 'email', minutes }))].slice(0, 5) } }),
    time: () => ({ start: at(start), end: at(end), ...(once ? {} : { recurrence: rule || dates.length ? [...(rule ? [`RRULE:${rule}`] : []), ...dates] : none }) }),
  };
  return Object.assign({}, ...fields.map((f) => parts[f]())) as Record<string, unknown>;
}
export const allFields = FIELDS;

/* ---------- both have changed it ---------- */

/** Takes each part from the side that changed it since `base`. When both did, the later one counts. */
export function merge(here: Shared, base: Shared, there: Shared, hereIsLater: boolean): Shared {
  const mine = new Set(differs(here, base)), theirs = new Set(differs(there, base));
  const next = { ...there };
  for (const f of FIELDS) if (mine.has(f) && (!theirs.has(f) || hereIsLater)) Object.assign(next, { [f]: here[f] });
  if (here.cancelled !== base.cancelled && (there.cancelled === base.cancelled || hereIsLater)) next.cancelled = here.cancelled;
  return next;
}
/** The columns of pl_event for what both sides know. `zone`: for an all-day event, which has none in Google. */
export function columnsOf(e: Shared, zone: string) {
  const { title, notes, location, color, busy, reminders, cancelled, time } = e;
  return { content: { title, notes, location, color, busy, reminders, cancelled }, series: { allDay: time.allDay, start: startOf(time.start), end: startOf(time.end), zone: time.zone ?? zone, rule: time.rule, dates: time.dates } };
}
