import { type ByDay, type Freq, formatRule, newRule, parseRule, type Rule } from '../../../../shared/repeat.ts';
import { dayOf, monthLength, weekday, ymd } from '../../../../shared/days.ts';

export const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const order = ['', 'first', 'second', 'third', 'fourth', 'fifth'];
const join = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const which = ({ nth: n, day }: ByDay) => (n === -1 ? `last ${weekdays[day]}` : n < 0 ? `${order[-n] ?? nth(-n)} to last ${weekdays[day]}` : n ? `${order[n] ?? nth(n)} ${weekdays[day]}` : weekdays[day]);
const isWorkWeek = (days: ByDay[]) => days.length === 5 && days.every((d) => !d.nth && d.day > 0 && d.day < 6);

/** The place of a day in its month: the fourth Friday, or the last one. */
export const placeInMonth = (day: number): ByDay => { const { d } = ymd(day); return { nth: d > 28 ? -1 : Math.ceil(d / 7), day: weekday(day) }; };
export const isLastOfKind = (day: number) => { const { y, m, d } = ymd(day); return d + 7 > monthLength(y, m); };

const shortDate = (until: string) => new Date(`${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

/** "Every 2 weeks on Monday and Friday, until 1 Mar 2027". `start` fills in what a rule leaves to its first day. */
export function describe(text: string, start: number): string {
  const r = parseRule(text);
  if (!r) return 'Repeats';
  const at = ymd(start), unit = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[r.freq];
  let s = r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  if (r.freq === 'WEEKLY') s = isWorkWeek(r.byDay) && r.interval === 1 ? 'Every weekday' : `${s} on ${join((r.byDay.length ? r.byDay : [{ nth: 0, day: weekday(start) }]).toSorted((a, b) => a.day - b.day).map((d) => weekdays[d.day]))}`;
  const dates = r.byMonthDay.map((d) => (d === -1 ? 'last day' : d < 0 ? `${nth(-d)} to last day` : nth(d)));
  if (r.freq === 'MONTHLY') s += r.byDay.length ? ` on the ${r.bySetPos.length ? `${r.bySetPos.map((n) => (n === -1 ? 'last' : order[n] ?? nth(n))).join(' and ')} ${isWorkWeek(r.byDay) ? 'weekday' : join(r.byDay.map((d) => weekdays[d.day]))}` : join(r.byDay.map(which))}` : ` on the ${join(dates.length ? dates : [nth(at.d)])}`;
  if (r.freq === 'YEARLY') s += ` ${r.byDay.length ? `on the ${join(r.byDay.map(which))} of` : `on ${join((r.byMonthDay.length ? r.byMonthDay : [at.d]).map(String))}`} ${join((r.byMonth.length ? r.byMonth : [at.m + 1]).map((m) => months[m - 1]))}`;
  if (r.freq === 'DAILY' && isWorkWeek(r.byDay)) s = 'Every weekday';
  return `${s}${r.count ? `, ${r.count === 1 ? 'once' : `${r.count} times`}` : r.until ? `, until ${shortDate(r.until)}` : ''}`;
}

const text = (freq: Freq, more: Partial<Rule> = {}) => formatRule({ ...newRule(freq), ...more });
/** The usual choices for something that starts on this day. */
export function presets(start: number) {
  const { d } = ymd(start), day = weekday(start), place = placeInMonth(start);
  const rules = [
    text('DAILY'), text('WEEKLY', { byDay: [{ nth: 0, day }] }), text('WEEKLY', { byDay: [1, 2, 3, 4, 5].map((n) => ({ nth: 0, day: n })) }),
    text('MONTHLY', { byMonthDay: [d] }), text('MONTHLY', { byDay: [place] }), ...(place.nth > 0 && isLastOfKind(start) ? [text('MONTHLY', { byDay: [{ nth: -1, day }] })] : []), text('YEARLY'),
  ];
  return rules.map((rule) => ({ rule, label: describe(rule, start) }));
}
/** The rule without its end, so that "every Friday until March" still counts as "every Friday". */
export const withoutEnd = (rule: string) => { const r = parseRule(rule); return r ? formatRule({ ...r, count: null, until: null, weekStart: 1 }) : rule; };
export { dayOf, formatRule, newRule, parseRule, type Rule };
