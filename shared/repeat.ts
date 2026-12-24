import { dateOf, dayAt, dayOf, isDate, monthLength, weekday, ymd } from './days.ts';

/** Repeat rules in the iCalendar form that Google Calendar uses, such as FREQ=WEEKLY;BYDAY=MO,FR. */
export const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
/** nth: 2 is the second one, -1 the last one, 0 every one. */
export type ByDay = { nth: number; day: number };
export type Rule = {
  freq: Freq; interval: number; count: number | null;
  /** As written: 20261225, or 20261225T042959Z. The last moment the rule may reach. */
  until: string | null;
  byDay: ByDay[]; byMonthDay: number[]; byMonth: number[]; byYearDay: number[]; byWeekNo: number[]; bySetPos: number[];
  weekStart: number;
};
export const newRule = (freq: Freq): Rule => ({ freq, interval: 1, count: null, until: null, byDay: [], byMonthDay: [], byMonth: [], byYearDay: [], byWeekNo: [], bySetPos: [], weekStart: 1 });

const LISTS = { BYMONTHDAY: ['byMonthDay', 31, true], BYMONTH: ['byMonth', 12, false], BYYEARDAY: ['byYearDay', 366, true], BYWEEKNO: ['byWeekNo', 53, true], BYSETPOS: ['bySetPos', 366, true] } as const;

/** Returns null for a rule that is wrong or that PA cannot follow, such as every hour. */
export function parseRule(text: string): Rule | null {
  const parts = new Map(text.trim().replace(/^RRULE:/i, '').toUpperCase().split(';').filter(Boolean).map((p) => p.split('=', 2) as [string, string]));
  const freq = parts.get('FREQ');
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  const rule = newRule(freq);
  for (const [key, value = ''] of parts) {
    if (key === 'INTERVAL' || key === 'COUNT') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 100_000) return null;
      rule[key === 'COUNT' ? 'count' : 'interval'] = n;
    } else if (key === 'UNTIL') {
      if (!/^\d{8}(T([01]\d|2[0-3])([0-5]\d){2}Z?)?$/.test(value) || !isDate(value.replace(/^(\d{4})(\d\d)(\d\d).*/, '$1-$2-$3'))) return null;
      rule.until = value;
    } else if (key === 'WKST') {
      if (!CODES.includes(value)) return null;
      rule.weekStart = CODES.indexOf(value);
    } else if (key === 'BYDAY') {
      for (const v of value.split(',')) {
        const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(v);
        if (!m) return null;
        rule.byDay.push({ nth: Number(m[1] ?? 0), day: CODES.indexOf(m[2]) });
      }
    } else if (key in LISTS) {
      const [name, max, negative] = LISTS[key as keyof typeof LISTS];
      const list = value.split(',').map(Number);
      if (list.some((n) => !Number.isInteger(n) || n === 0 || Math.abs(n) > max || (n < 0 && !negative))) return null;
      rule[name] = list;
    } else if (key.startsWith('BY') && value.includes(',')) return null; // several times a day
  }
  return rule;
}

export function formatRule(r: Rule): string {
  const list = (key: string, values: (string | number)[]) => (values.length ? [`${key}=${values.join(',')}`] : []);
  return [
    `FREQ=${r.freq}`,
    ...(r.interval > 1 ? [`INTERVAL=${r.interval}`] : []),
    ...list('BYMONTH', r.byMonth), ...list('BYWEEKNO', r.byWeekNo), ...list('BYYEARDAY', r.byYearDay), ...list('BYMONTHDAY', r.byMonthDay),
    ...list('BYDAY', r.byDay.map((d) => `${d.nth || ''}${CODES[d.day]}`)), ...list('BYSETPOS', r.bySetPos),
    ...(r.count ? [`COUNT=${r.count}`] : r.until ? [`UNTIL=${r.until}`] : []),
    ...(r.weekStart === 1 ? [] : [`WKST=${CODES[r.weekStart]}`]),
  ].join(';');
}

/** Named weekdays between two days: every Monday, the second Monday or the last one. */
function named(byDay: ByDay[], first: number, last: number): number[] {
  return byDay.flatMap(({ nth, day }) => {
    const all: number[] = [];
    for (let d = first + ((day - weekday(first) + 7) % 7); d <= last; d += 7) all.push(d);
    const one = nth ? all.at(nth > 0 ? nth - 1 : nth) : undefined;
    return nth ? (one === undefined ? [] : [one]) : all;
  });
}

function inMonth(r: Rule, y: number, m: number, startDate: number): number[] {
  const length = monthLength(y, m), first = dayAt(y, m, 1);
  const dates = (r.byMonthDay.length || r.byDay.length ? r.byMonthDay : [startDate])
    .map((d) => (d > 0 ? d : length + 1 + d)).filter((d) => d >= 1 && d <= length).map((d) => first + d - 1);
  if (!r.byDay.length) return dates;
  const days = named(r.byDay, first, first + length - 1);
  return r.byMonthDay.length ? dates.filter((d) => days.includes(d)) : days;
}

/** The first day of week 1: the first week with at least four days in the year. */
function weekOne(y: number, weekStart: number) {
  const jan1 = dayAt(y, 0, 1), begin = jan1 - ((weekday(jan1) - weekStart + 7) % 7);
  return jan1 - begin <= 3 ? begin : begin + 7;
}

function inYear(r: Rule, y: number, start: number): number[] {
  const { m: startMonth, d: startDate } = ymd(start);
  const first = dayAt(y, 0, 1), last = dayAt(y, 11, 31), length = last - first + 1;
  const months = r.byMonth.map((m) => m - 1);
  const limit = (days: number[]) => days.filter((d) => {
    const at = ymd(d), left = monthLength(at.y, at.m) + 1;
    return (!months.length || months.includes(at.m)) && (!r.byMonthDay.length || r.byMonthDay.some((n) => (n > 0 ? n : left + n) === at.d));
  });
  const onWeekday = (d: number) => !r.byDay.length || r.byDay.some((b) => b.day === weekday(d));
  if (r.byYearDay.length) return limit(r.byYearDay.map((n) => (n > 0 ? n : length + 1 + n)).filter((n) => n >= 1 && n <= length).map((n) => first + n - 1)).filter(onWeekday);
  if (r.byWeekNo.length) {
    const one = weekOne(y, r.weekStart), weeks = (weekOne(y + 1, r.weekStart) - one) / 7;
    const days = r.byWeekNo.map((n) => (n > 0 ? n : weeks + 1 + n)).filter((n) => n >= 1 && n <= weeks).flatMap((n) => [0, 1, 2, 3, 4, 5, 6].map((i) => one + (n - 1) * 7 + i));
    return limit(days).filter(r.byDay.length ? onWeekday : (d) => weekday(d) === weekday(start));
  }
  if (r.byDay.length && !r.byMonth.length && !r.byMonthDay.length) return named(r.byDay, first, last);
  const all = r.byMonthDay.length ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [startMonth];
  return (months.length ? months : all).flatMap((m) => inMonth(r, y, m, startDate));
}

/** Days that fit the rule, from `start` on and between `from` and `to`, in order. */
function fitting(r: Rule, start: number, from: number, to: number): number[] {
  const out: number[] = [];
  const near = Math.max(from, start), s = ymd(start), f = ymd(near);
  const week = start - ((weekday(start) - r.weekStart + 7) % 7);
  // Without a count, nothing before `from` matters, so begin there.
  const gap = { DAILY: near - start, WEEKLY: (near - week) / 7, MONTHLY: (f.y - s.y) * 12 + f.m - s.m, YEARLY: f.y - s.y }[r.freq];
  let left = r.count ?? Infinity;
  for (let i = r.count ? 0 : Math.max(0, Math.floor(gap / r.interval) - 1); ; i++) {
    const step = i * r.interval;
    let begin: number, days: number[];
    if (r.freq === 'DAILY' || r.freq === 'WEEKLY') {
      begin = r.freq === 'DAILY' ? start + step : week + step * 7;
      days = r.freq === 'DAILY' ? [begin] : (r.byDay.length ? r.byDay.map((d) => d.day) : [weekday(start)]).map((d) => begin + ((d - r.weekStart + 7) % 7));
      days = days.filter((d) => {
        const at = ymd(d);
        return (!r.byMonth.length || r.byMonth.includes(at.m + 1))
          && (r.freq === 'WEEKLY' || ((!r.byDay.length || r.byDay.some((b) => b.day === weekday(d))) && (!r.byMonthDay.length || r.byMonthDay.some((n) => (n > 0 ? n : monthLength(at.y, at.m) + 1 + n) === at.d))));
      });
    } else if (r.freq === 'MONTHLY') {
      const month = s.m + step, y = s.y + Math.floor(month / 12), m = month % 12;
      begin = dayAt(y, m, 1);
      days = r.byMonth.length && !r.byMonth.includes(m + 1) ? [] : inMonth(r, y, m, s.d);
    } else {
      begin = dayAt(s.y + step, 0, 1) - 7; // week 1 can begin in December
      days = inYear(r, s.y + step, start);
    }
    if (begin > to) return out;
    days = [...new Set(days)].sort((a, b) => a - b);
    if (r.bySetPos.length) days = [...new Set(r.bySetPos.map((n) => days.at(n > 0 ? n - 1 : n)).filter((d) => d !== undefined))].sort((a, b) => a - b);
    for (const d of days) {
      if (d < start) continue;
      if (d > to || left-- <= 0) return out;
      if (d >= from) out.push(d);
    }
  }
}

/** The days a series falls on between `from` and `to`. Its first day always counts, even where the rule would skip it. */
export function ruleDays(r: Rule, start: number, from: number, to: number): number[] {
  if (to < start) return [];
  const count = r.count === null ? null : fitting({ ...r, count: 1 }, start, start, start)[0] === start ? r.count : r.count - 1;
  const days = count === 0 ? [] : fitting({ ...r, count }, start, from, to);
  return start >= from && days[0] !== start ? [start, ...days] : days;
}
/** The first day on or after `start` that fits the rule. */
export const firstDay = (r: Rule, start: number) => fitting({ ...r, count: 1 }, start, start, start + 36_600)[0] ?? start;

/** Keeps a rule in step when one of its days moves: every Wednesday becomes every Thursday. */
export function moveRule(r: Rule, from: number, to: number): Rule {
  const a = ymd(from), b = ymd(to), left = monthLength(b.y, b.m) - b.d;
  const swap = (list: number[], x: number, y: number) => [...new Set(list.map((n) => (n === x ? y : n)))].sort((p, q) => p - q);
  const [only] = r.byDay;
  let byDay = r.byDay;
  if (r.freq === 'WEEKLY') byDay = swap(r.byDay.map((d) => d.day), weekday(from), weekday(to)).map((day) => ({ nth: 0, day }));
  else if (r.byDay.length === 1 && only.nth && only.day === weekday(from)) byDay = [{ day: weekday(to), nth: (only.nth < 0 && left < 7) || b.d > 28 ? -1 : Math.ceil(b.d / 7) }];
  return {
    ...r, byDay,
    byMonthDay: r.byMonthDay.includes(a.d) ? swap(r.byMonthDay, a.d, b.d) : r.byMonthDay.length === 1 && a.d === monthLength(a.y, a.m) + 1 + r.byMonthDay[0] && left ? [b.d] : r.byMonthDay,
    byMonth: r.freq === 'YEARLY' ? swap(r.byMonth, a.m + 1, b.m + 1) : r.byMonth,
  };
}

/* ---------- tasks: ticking one off brings the next one ---------- */

/** "Every week" from a Friday becomes "every Friday", so that putting one off does not move the ones after it. */
export function pinRule(text: string, due: string): string {
  const r = parseRule(text), day = dayOf(due), { m, d } = ymd(day);
  if (!r || r.byDay.length || r.byMonthDay.length || r.byYearDay.length || r.byWeekNo.length) return text;
  if (r.freq === 'WEEKLY') r.byDay = [{ nth: 0, day: weekday(day) }];
  if (r.freq === 'MONTHLY' || r.freq === 'YEARLY') r.byMonthDay = [d];
  if (r.freq === 'YEARLY' && !r.byMonth.length) r.byMonth = [m + 1];
  return formatRule(r);
}
/** The day and rule of the next one, always after today. Null when this was the last. */
export function nextDue(text: string, due: string, today: string): { due: string; rule: string } | null {
  const r = parseRule(text);
  if (!r) return null;
  const start = dayOf(due), after = Math.max(start, dayOf(today)) + 1, endless = { ...r, count: null };
  // Far enough for 29 February, and for rules that rarely fit.
  const next = [40, 800, 366 * 30].map((n) => ruleDays(endless, start, after, after + n)[0]).find((d) => d !== undefined);
  if (next === undefined || (r.until && dateOf(next).replaceAll('-', '') > r.until.slice(0, 8))) return null;
  const left = r.count && r.count - ruleDays(endless, start, start, next - 1).length;
  return left !== null && left < 1 ? null : { due: dateOf(next), rule: formatRule({ ...r, count: left }) };
}
