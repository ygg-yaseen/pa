import { DAY, dateOf, dayOf } from '../../../shared/days.ts';
import { firstDay, formatRule, moveRule, parseRule, type Rule, ruleDays } from '../../../shared/repeat.ts';
import { instant, isZone, wall } from './zone.ts';

/** When an event is. All-day events run from midnight to midnight in UTC, whatever the reader's time zone. */
export type When = { allDay: boolean; start: number; end: number; zone: string };
/** rule: how it repeats. dates: single dates added or left out (RDATE and EXDATE lines, and any second rule). */
export type Repeat = { rule: string | null; dates: string[] };
export type Series = When & Repeat;

export const repeats = (r: Repeat) => r.rule !== null || r.dates.length > 0;

/** An occurrence is known by its planned start, even after it has been moved. */
export const keyOf = (allDay: boolean, start: number) => (allDay ? dateOf(start / DAY) : new Date(start).toISOString().replace('.000', ''));
export const startOf = (key: string) => (key.length === 10 ? dayOf(key) * DAY : Date.parse(key));

const zoneOf = (w: When) => (w.allDay ? 'UTC' : w.zone);
const local = (w: When) => wall(w.start, zoneOf(w));
export const dayIn = (w: When) => Math.floor(local(w) / DAY);
const clockIn = (w: When) => local(w) - dayIn(w) * DAY;
const moment = (w: When, day: number, clock: number) => instant(day * DAY + clock, zoneOf(w));

const compact = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d+/g, '');
/** 20261225, 20261225T093000 or 20261225T040000Z. */
function readStamp(s: string, zone: string): number {
  const [, y, mo, d, h = '0', mi = '0', se = '0', z] = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/.exec(s) ?? [];
  if (!y) return NaN;
  const at = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
  return z ? at : instant(at, zone);
}

/** The last day a rule may fall on. */
function untilDay(rule: Rule, w: When): number {
  if (!rule.until) return Infinity;
  if (w.allDay || rule.until.length === 8) return dayOf(rule.until.replace(/^(\d{4})(\d\d)(\d\d).*/, '$1-$2-$3'));
  const last = wall(readStamp(rule.until, w.zone), w.zone), day = Math.floor(last / DAY);
  return last - day * DAY >= clockIn(w) ? day : day - 1;
}
/** Google Calendar wants the exact last moment for timed events, and a plain date for all-day ones. */
function withUntil(rule: Rule, w: When, day: number): string {
  const until = w.allDay ? dateOf(day).replaceAll('-', '') : compact(instant((day + 1) * DAY - 1000, w.zone));
  return formatRule({ ...rule, count: null, until });
}
/** For people, a rule ends on a day. */
export function forReading(w: When, text: string | null): string | null {
  const rule = text === null ? null : parseRule(text);
  return rule?.until ? formatRule({ ...rule, until: dateOf(untilDay(rule, w)).replaceAll('-', '') }) : text;
}
export function forStoring(w: When, text: string | null): string | null {
  const rule = text === null ? null : parseRule(text);
  return rule?.until ? withUntil(rule, w, untilDay(rule, w)) : text;
}

type Line = { kind: string; at: number[]; days: number[]; text: string };
function readLine(line: string, w: When): Line {
  const [head, body = ''] = line.split(/:(.*)/s);
  const [kind, ...params] = head.toUpperCase().split(';');
  if (kind === 'RRULE' || kind === 'EXRULE') return { kind, at: [], days: [], text: body };
  const named = /TZID=([^;:]+)/i.exec(head)?.[1], zone = named && isZone(named) ? named : w.zone;
  const values = body.split(',').map((v) => v.split('/')[0].trim()).filter((v) => Number.isFinite(readStamp(v, 'UTC')));
  const whole = params.includes('VALUE=DATE') || (values.length > 0 && values.every((v) => v.length === 8));
  if (whole && !w.allDay) return { kind, at: [], days: values.map((v) => readStamp(v, 'UTC') / DAY), text: body };
  return { kind, at: values.map((v) => readStamp(w.allDay ? v.slice(0, 8) : v, w.allDay ? 'UTC' : zone)), days: [], text: body };
}
const writeDates = (kind: string, w: When, at: number[]) => (w.allDay ? `${kind};VALUE=DATE:${at.map((a) => compact(a).slice(0, 8)).join(',')}` : `${kind}:${at.map(compact).join(',')}`);

/** How far back to look for one that is still going on. Nothing that repeats takes this long. */
const LONGEST = 1000 * DAY;

/** The planned starts of a series that touch the time between `from` and `to`. */
export function occurrences(s: Series, from: number, to: number): number[] {
  if (!(from <= to)) return []; // also when one of them is not a time at all
  const length = s.end - s.start, first = dayIn(s), clock = clockIn(s);
  const lo = Math.floor((from - Math.min(length, LONGEST)) / DAY) - 1, hi = Math.floor(to / DAY) + 1;
  const lines = s.dates.map((l) => readLine(l, s));
  const run = (text: string) => {
    const rule = parseRule(text);
    if (!rule) return [s.start]; // not a rule PA can follow: show the first one only
    return ruleDays(rule, first, lo, Math.min(hi, untilDay(rule, s))).map((d) => (d === first ? s.start : moment(s, d, clock)));
  };
  const found = new Set<number>(s.rule === null ? [s.start] : run(s.rule));
  for (const l of lines) for (const at of l.kind === 'RRULE' ? run(l.text) : l.kind === 'RDATE' ? [...l.at, ...l.days.map((d) => moment(s, d, clock))] : []) found.add(at);
  const outDays = new Set<number>();
  for (const l of lines) {
    if (l.kind === 'EXDATE') { l.at.forEach((at) => found.delete(at)); l.days.forEach((d) => outDays.add(d)); }
    if (l.kind === 'EXRULE') run(l.text).forEach((at) => found.delete(at));
  }
  return [...found].filter((at) => at < to && (at >= from || at + length > from) && !outDays.has(Math.floor(wall(at, zoneOf(s)) / DAY))).sort((a, b) => a - b);
}

/** A time after which the series is certainly over, or null if it goes on for ever. */
export function lastEnd(s: Series): number | null {
  const length = s.end - s.start, first = dayIn(s);
  let last = s.end;
  for (const text of [...(s.rule === null ? [] : [s.rule]), ...s.dates.map((l) => readLine(l, s)).filter((l) => l.kind === 'RRULE').map((l) => l.text)]) {
    const rule = parseRule(text);
    if (!rule) continue;
    if (!rule.count && !rule.until) return null;
    const day = rule.count ? ruleDays(rule, first, first, first + 400_000).at(-1)! : untilDay(rule, s);
    last = Math.max(last, (day + 2) * DAY + length);
  }
  for (const l of s.dates.map((x) => readLine(x, s))) if (l.kind === 'RDATE') last = Math.max(last, ...l.at.map((at) => at + length), ...l.days.map((d) => (d + 2) * DAY + length));
  return last;
}

/** Starts the series on a day its rule falls on. */
export function align<T extends Series>(s: T): T {
  const rule = s.rule === null ? null : parseRule(s.rule);
  const day = rule ? firstDay({ ...rule, until: null }, dayIn(s)) : dayIn(s);
  if (day === dayIn(s)) return s;
  const start = moment(s, day, clockIn(s));
  return { ...s, start, end: start + s.end - s.start };
}

/** The whole series after somebody changed one occurrence from `seen` to `next`: other days and times follow. Also says where each old occurrence went. */
export function moveSeries(s: Series, seen: When, next: When): { series: Series; follow: (start: number) => number } {
  const from = dayIn(seen), to = dayIn(next), days = to - from;
  // The occurrence may differ from its series, being all day for example. Only what was changed about it now counts for the others.
  const sameClock = clockIn(next) === clockIn(seen) && next.allDay === seen.allDay && next.zone === seen.zone;
  const { allDay, zone } = sameClock ? s : next;
  const sameLength = (next.end - next.start === seen.end - seen.start && next.allDay === seen.allDay) || allDay !== next.allDay;
  const rule = s.rule === null ? null : parseRule(s.rule);
  const moved = rule && days ? moveRule(rule, from, to) : rule;
  // Moving Wednesday in "Monday, Wednesday, Friday" leaves a series that began on a Monday where it began.
  const several = rule?.freq === 'WEEKLY' && rule.byDay.length > 1 && (dayIn(s) - from) % 7 !== 0;
  const shape: When = { allDay, zone, start: 0, end: 0 };
  const clock = sameClock ? clockIn(s) : clockIn(next), length = sameLength && allDay === s.allDay ? s.end - s.start : next.end - next.start;
  const place = (day: number) => moment(shape, day, clock);
  const start = place(dayIn(s) + (several ? 0 : days));
  const when: When = { ...shape, start, end: start + length };
  const oldDay = (at: number) => Math.floor(wall(at, zoneOf(s)) / DAY);
  const follow = (at: number) => { const d = oldDay(at); return place(several && (d - from) % 7 !== 0 ? d : d + days); };
  const dates = s.dates.flatMap((text) => {
    const l = readLine(text, s), at = [...l.at.map(follow), ...l.days.map((d) => follow(moment(s, d, clockIn(s))))];
    return l.kind.endsWith('RULE') ? [text] : at.length ? [writeDates(l.kind, when, at)] : [];
  });
  const text = moved && (moved.until ? withUntil(moved, when, untilDay(rule!, s) + (several ? 0 : days)) : formatRule(moved));
  return { series: align({ ...when, rule: s.rule === null ? null : text ?? s.rule, dates }), follow };
}

/** Ends the series just before the occurrence that starts at `at`, and gives what is left for a new one. */
export function splitSeries(s: Series, at: number): { before: Repeat; after: Repeat } {
  const day = Math.floor(wall(at, zoneOf(s)) / DAY), rule = s.rule === null ? null : parseRule(s.rule);
  const part = (keep: (at: number) => boolean) => s.dates.flatMap((text) => {
    const l = readLine(text, s);
    if (l.kind.endsWith('RULE')) return [text];
    const left = [...l.at, ...l.days.map((d) => moment(s, d, clockIn(s)))].filter(keep);
    return left.length ? [writeDates(l.kind, s, left)] : [];
  });
  const used = rule?.count ? ruleDays(rule, dayIn(s), dayIn(s), day - 1).length : 0;
  return {
    before: { rule: rule ? withUntil(rule, s, day - 1) : s.rule, dates: part((t) => t < at) },
    after: { rule: rule?.count ? formatRule({ ...rule, count: Math.max(1, rule.count - used) }) : s.rule, dates: part((t) => t >= at) },
  };
}
/** Leaves out single occurrences. */
export const without = (s: When, starts: number[]) => (starts.length ? [writeDates('EXDATE', s, starts)] : []);
