import { dateOf, dayAt, monthLength, weekday, ymd } from '../../../../shared/days.ts';
import { firstDay, formatRule, newRule, parseRule, type Rule } from '../../../../shared/repeat.ts';

/**
 * Reads a line such as "Pay rent every month on the 1st 9am !high #Home".
 * What it understands leaves the title. `skip` names the parts somebody wants left alone.
 */
export type Part = 'due' | 'time' | 'minutes' | 'rule' | 'priority' | 'list';
export type Quick = { title: string; due: number | null; time: number | null; minutes: number | null; rule: string | null; priority: number; list: number | null };
/** `day`: the one in view, taken where the line names none. */
export type Setting = { today: number; now: number; day?: number; lists?: { id: number; name: string }[]; skip?: Part[] };

const DAYS: Record<string, number> = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tues: 2, tue: 2, wednesday: 3, weds: 3, wed: 3, thursday: 4, thurs: 4, thur: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
const LONG = 'sunday|monday|tuesday|wednesday|thursday|friday|saturday', NAME = `${LONG}|sun|mon|tues|tue|weds|wed|thurs|thur|thu|fri|sat`;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, other: 2, second: 2 };
const NUMBER = '\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten';
const NTH = '(?:st|nd|rd|th)', ORDER: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 };
const HALVES: Record<string, number> = { morning: 9 * 60, afternoon: 14 * 60, evening: 18 * 60, night: 20 * 60 };
const DONE = '\0'; // stands where something was understood
const END = `(?=[\\s${DONE},;.!?]*$)`; // nothing but understood words after it
/** A clock time or a part of the day comes next. "sat 9am" is a day, "sat nav" is not. */
const THEN = '(?=,?\\s*(?:(?:at|@|from)\\s*\\d|\\d{1,2}(?:[:.]\\d\\d)?\\s*[ap]\\.?m(?!\\p{L})|\\d{1,2}:\\d\\d|\\d{1,2}\\s*(?:-|–|to)\\s*\\d{1,2}(?::\\d\\d|\\s*[ap]\\.?m(?!\\p{L}))|(?:noon|midday|morning|afternoon|evening|night)(?!\\p{L})))';

const number = (s: string) => NUMBERS[s.toLowerCase()] ?? Number(s);
const monthOf = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());
const dayNamed = (s: string) => DAYS[s.toLowerCase()];
/** Whole words only, and nothing out of an address or a number: not "monday.com", not "v2.5". */
const re = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}@/#]|\\d[.:/-])(?:${body})(?![\\p{L}\\p{N}]|[.@/]\\p{L}|[-/:.]\\d)`, 'giu');
type Groups = Record<string, string | undefined>;

const addMonths = (day: number, n: number) => { const { y, m, d } = ymd(day), at = ymd(dayAt(y, m + n, 1)); return dayAt(at.y, at.m, Math.min(d, monthLength(at.y, at.m))); };
/** The next 5 March, this year or a later one. */
function dated(d: number, m: number, year: string | undefined, today: number): number | null {
  if (m < 0 || m > 11 || d < 1) return null;
  if (year) { const y = Number(year.length === 2 ? `20${year}` : year); return d <= monthLength(y, m) ? dayAt(y, m, d) : null; }
  for (let y = ymd(today).y; y < ymd(today).y + 9; y++) if (d <= monthLength(y, m) && dayAt(y, m, d) >= today) return dayAt(y, m, d);
  return null;
}
/** The next 5th, in this month or a later one. */
function nextDate(d: number, today: number): number | null {
  const { y, m } = ymd(today);
  for (let i = 0; i < 12; i++) { const at = ymd(dayAt(y, m + i, 1)); if (d >= 1 && d <= monthLength(at.y, at.m) && dayAt(at.y, at.m, d) >= today) return dayAt(at.y, at.m, d); }
  return null;
}

/** A weekday by itself. "mon-wed" and "sat or sun" are not one day, so they stay in the title. */
const NEXT = '(?:\\s*(?:-|–|to|or|and|&|,|/|\\+)\\s*|\\s+)', solo = (names: string) => `(?<!(?:${NAME})${NEXT})(?<w>${names})(?!${NEXT}(?:${NAME})(?!\\p{L}))`;

type Found = { from: number; to: number; day: number; time?: number };
/** Every date in a text. */
function dates(text: string, today: number): Found[] {
  const out: Found[] = [], nextMonday = today - ((weekday(today) + 6) % 7) + 7, saturday = today + (weekday(today) === 0 ? 0 : 6 - weekday(today));
  const each = (body: string, read: (g: Groups) => number | null, time?: number) => {
    for (const m of text.matchAll(re(`(?:(?:on|by|due|before|from|starting|for|this|(?:this )?coming)\\s+)?(?:${body})`))) {
      const day = read(m.groups ?? {});
      if (day !== null) out.push({ from: m.index, to: m.index + m[0].length, day, time });
    }
  };
  /** A date may have its weekday beside it: "Fri, 25 Dec" or "25 Dec (Fri)". */
  const exact = (body: string, read: (g: Groups) => number | null) => {
    each(`(?:(?:${NAME}),?\\s+)?${body}`, read);
    each(`${body},?\\s+\\(?(?<w>${NAME})\\)?`, (g) => { const day = read(g); return day !== null && weekday(day) === dayNamed(g.w!) ? day : null; });
  };
  each('today', () => today); each('tonight', () => today, HALVES.night); each('tomorrow|tmrw|tmr', () => today + 1); each('(?:the )?day after tomorrow', () => today + 2);
  each('eod|end of (?:the )?day', () => today, 18 * 60); each('eow|end of (?:the )?week', () => nextMonday - 3 + (nextMonday - 3 < today ? 7 : 0));
  const end = (y: number, m: number) => dayAt(y, m + 1, 1) - 1;
  each('eom|end of (?:the )?month', () => end(ymd(today).y, ymd(today).m));
  each(`end of (?<m>${MONTH})`, (g) => { const m = monthOf(g.m!), y = ymd(today).y; return end(y, m) < today ? end(y + 1, m) : end(y, m); });
  exact('(?<y>\\d{4})-(?<m>\\d\\d)-(?<d>\\d\\d)', (g) => dated(Number(g.d), Number(g.m) - 1, g.y, today));
  exact(`(?:the )?(?<d>\\d{1,2})${NTH}?(?: of)?[ -](?<m>${MONTH})(?:,?[ -](?<y>\\d{4}))?`, (g) => dated(Number(g.d), monthOf(g.m!), g.y, today));
  exact(`(?<m>${MONTH}) (?<d>\\d{1,2})${NTH}?(?:,? (?<y>\\d{4}))?`, (g) => dated(Number(g.d), monthOf(g.m!), g.y, today));
  exact('(?<d>\\d{1,2})[/.-](?<m>\\d{1,2})[/.-](?<y>\\d{4}|\\d\\d)', (g) => dated(Number(g.d), Number(g.m) - 1, g.y, today) ?? dated(Number(g.m), Number(g.d) - 1, g.y, today));
  for (const body of ['(?:on|by|due|before) (?<d>\\d{1,2})/(?<m>\\d{1,2})', `(?<d>\\d{1,2})/(?<m>\\d{1,2})(?:${END}|${THEN})`]) exact(body, (g) => dated(Number(g.d), Number(g.m) - 1, undefined, today) ?? dated(Number(g.m), Number(g.d) - 1, undefined, today));
  exact(`(?:the )?(?<d>\\d{1,2})${NTH}(?:${END}|${THEN})`, (g) => nextDate(Number(g.d), today)); each(`on (?<d>\\d{1,2})${THEN}`, (g) => nextDate(Number(g.d), today));
  each(`(?:in|after) (?<n>${NUMBER}) (?<u>day|week|month|year)s?`, (g) => { const n = number(g.n!); return g.u === 'day' ? today + n : g.u === 'week' ? today + 7 * n : addMonths(today, g.u === 'month' ? n : 12 * n); });
  each('next week', () => nextMonday); each('next month', () => addMonths(today - ymd(today).d + 1, 1));
  each('(?:the )?weekend', () => saturday); each('next weekend', () => saturday + (weekday(saturday) === 0 ? 6 : 7));
  const nearest = (name: string) => today + (((dayNamed(name) - weekday(today) + 7) % 7) || 7);
  each(solo(LONG), (g) => nearest(g.w!)); each(`${solo(NAME)}(?:${END}|${THEN})`, (g) => nearest(g.w!)); each(`(?<=^\\s*)(?<w>${NAME})(?=:\\s)`, (g) => nearest(g.w!));
  each(`next ${solo(NAME)}`, (g) => nextMonday + ((dayNamed(g.w!) + 6) % 7));
  for (const m of text.matchAll(re(`(?:on|by|due|before|this|(?:this )?coming) ${solo(NAME)}`))) out.push({ from: m.index, to: m.index + m[0].length, day: nearest(m.groups!.w) });
  // "from 10 jan to 15 jan" and "today or tomorrow" are not one day either.
  const link = /^\s*(?:-|–|to|or|and|&)\s*$/i, beside = (a: Found, b: Found) => (a.to <= b.from && link.test(text.slice(a.to, b.from))) || (b.to <= a.from && link.test(text.slice(b.to, a.from)));
  return out.filter((a) => !out.some((b) => beside(a, b)) && !/\d(?:st|nd|rd|th)?\s*(?:-|–|to|and|&)\s*$/i.test(text.slice(0, a.from)));
}
/** Of several dates the last one counts, and of two that end together the longer one. */
const lastOf = (list: Found[]) => list.sort((a, b) => b.to - a.to || a.from - b.from)[0];

/** 5, 30 and "pm" as minutes of the day. Without am or pm, 1 to 7 means the afternoon when `guess` is set. */
function clockOf(h: string, m: string | undefined, half: string | undefined, guess = false): number | null {
  const hour = Number(h), min = Number(m ?? 0);
  if (min > 59) return null;
  if (half) return hour >= 1 && hour <= 12 ? ((hour % 12) + (/^p/i.test(half) ? 12 : 0)) * 60 + min : null;
  return hour > 23 ? null : (guess && hour >= 1 && hour < 8 ? hour + 12 : hour) * 60 + min;
}

/** 8 in the evening, 9 at night. Null for the small hours: whose night is that? */
function clockIn(h: string, m: string | undefined, half: string): number | null {
  const hour = Number(h), min = Number(m ?? 0), night = /night/i.test(half);
  if (hour < 1 || hour > 23 || min > 59 || (night && (hour < 5 || hour === 12))) return null;
  return (hour < 12 && !/morning/i.test(half) ? hour + 12 : hour) * 60 + min;
}

export function readQuick(line: string, { today, now, day = today, lists = [], skip = [] }: Setting): Quick {
  let rest = line;
  const q: Quick = { title: '', due: null, time: null, minutes: null, rule: null, priority: 0, list: null };
  const cut = (from: number, to: number) => { rest = rest.slice(0, from) + DONE + rest.slice(to); };
  /** Tries a pattern; `use` says whether it makes sense here. */
  const take = (body: string | RegExp, use: (g: Groups) => boolean | void) => {
    for (const m of rest.matchAll(typeof body === 'string' ? re(body) : body)) if (use(m.groups ?? {}) !== false) { cut(m.index, m.index + m[0].length); return true; }
    return false;
  };

  if (!skip.includes('priority')) take(/(?<!\S)!(?:(?<high>!!|high|1)|(?<medium>!|medium|med|2)|low|3)?(?!\S)/giu, (g) => { q.priority = g.high ? 3 : g.medium ? 2 : 1; });
  if (!skip.includes('list')) {
    const plain = (s: string) => s.toLowerCase().replace(/\s+/g, '');
    for (const m of rest.matchAll(/(?<!\S)#(?=\S)/g)) {
      const after = rest.slice(m.index + 1), word = /^[^\s,;]+/.exec(after)![0];
      const exact = lists.toSorted((a, b) => b.name.length - a.name.length).find((l) => after.toLowerCase().startsWith(l.name.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(after.slice(l.name.length)));
      const near = lists.filter((l) => plain(l.name).startsWith(word.toLowerCase())), one = near.find((l) => plain(l.name) === word.toLowerCase()) ?? (near.length === 1 && word.length > 1 ? near[0] : undefined);
      const list = exact ?? one;
      if (!list) continue;
      q.list = list.id;
      cut(m.index, m.index + 1 + (exact ? exact.name.length : word.length));
      break;
    }
  }

  let rule: Rule | null = null;
  if (!skip.includes('rule')) {
    const set = (freq: Rule['freq'], more: Partial<Rule> = {}) => { rule = { ...newRule(freq), ...more }; };
    const several = (s: string) => {
      const span = new RegExp(`^(${NAME})\\s*(?:-|–|to)\\s*(${NAME})$`, 'i').exec(s.trim());
      const days = span ? Array.from({ length: ((dayNamed(span[2]) - dayNamed(span[1]) + 7) % 7) + 1 }, (_, i) => (dayNamed(span[1]) + i) % 7) : (s.match(new RegExp(`${NAME}`, 'gi')) ?? []).map(dayNamed);
      return [...new Set(days)].sort((a, b) => a - b).map((day) => ({ nth: 0, day }));
    };
    const some = `(?:${NAME})(?:s)?(?:(?:\\s*(?:,\\s*and|,|and|&|\\+|-|–|to)\\s*|\\s+)(?:${NAME})s?)*`, date = `(?:the )?(?:(?<d>\\d{1,2})${NTH}?|(?<end>last day))`;
    const onDate = (g: Groups) => ({ byMonthDay: [g.end ? -1 : Number(g.d)] }), good = (g: Groups) => Boolean(g.end) || (Number(g.d) >= 1 && Number(g.d) <= 31);
    const each = 'every|each';
    void (take(`(?:(?:${each}) ?day|daily) except (?:on )?(?<w>${some})`, (g) => { const off = several(g.w!).map((d) => d.day); set('WEEKLY', { byDay: [0, 1, 2, 3, 4, 5, 6].filter((d) => !off.includes(d)).map((day) => ({ nth: 0, day })) }); })
      || take(`(?:${each}) (?:(?:week|work|working )day)s?|(?:on )?weekdays`, () => set('WEEKLY', { byDay: several('mon-fri') }))
      || take(`(?:${each}) weekend|(?:on )?weekends`, () => set('WEEKLY', { byDay: several('sat, sun') }))
      || take(`(?:(?:${each}) month|monthly) on ${date}|(?:on )?${date.replace('<d>', '<d2>').replace('<end>', '<end2>')} of (?:${each}) month|(?:${each}) (?:(?<d3>\\d{1,2})${NTH}(?: of (?:the |each |every )?month)?|(?<end3>last day of the month))(?! (?:${MONTH})| of (?:${MONTH}))`, (g) => {
        const at = { d: g.d ?? g.d2 ?? g.d3, end: g.end ?? g.end2 ?? g.end3 };
        return good(at) ? set('MONTHLY', onDate(at)) : false;
      })
      || take(`(?:(?:${each}) month|monthly) on the (?<n>first|second|third|fourth|last) (?<w>${NAME})|(?:on )?(?:the )?(?<n2>first|second|third|fourth|last) (?<w2>${NAME}) of (?:${each}) month|(?:${each}) (?<n3>first|third|fourth|last) (?<w3>${NAME})(?: of the month)?|(?:${each}) (?<n4>second) (?<w4>${NAME}) of the month`, (g) => {
        set('MONTHLY', { byDay: [{ nth: ORDER[(g.n ?? g.n2 ?? g.n3 ?? g.n4)!.toLowerCase()], day: dayNamed((g.w ?? g.w2 ?? g.w3 ?? g.w4)!) }] });
      })
      || take(`(?:${each}) (?:(?<d>\\d{1,2})${NTH}?(?: of)? (?<m>${MONTH})|(?<m2>${MONTH}) (?<d2>\\d{1,2})${NTH}?)`, (g) => {
        const d = Number(g.d ?? g.d2), m = monthOf((g.m ?? g.m2)!);
        return d >= 1 && d <= monthLength(2028, m) ? set('YEARLY', { byMonth: [m + 1], byMonthDay: [d] }) : false;
      })
      || take(`(?:${each}) (?<n>${NUMBER}|other|second) (?<u>day|week|month|year)s?(?: on (?<w>${some}))?`, (g) => {
        const n = number(g.n!);
        if (n < 1) return false;
        set(({ day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' } as const)[g.u!.toLowerCase() as 'day'], { interval: n, byDay: g.w && /week/i.test(g.u!) ? several(g.w) : [] });
      })
      || take(`(?:${each}) (?:other|second) (?<w>${NAME})`, (g) => set('WEEKLY', { interval: 2, byDay: several(g.w!) }))
      || take(`(?:(?:${each}) week|weekly) on (?<w>${some})|(?:${each}) (?<w2>${some})|(?:on )?(?<w3>(?:${LONG})s(?:\\s*(?:,\\s*and|,|and|&)\\s*(?:${LONG})s)*)`, (g) => set('WEEKLY', { byDay: several((g.w ?? g.w2 ?? g.w3)!) }))
      || take(`(?:on )?(?<w>(?:${NAME})(?:(?:\\s*(?:,\\s*and|,|and|&|\\+|/)\\s*|\\s+)(?:${NAME}))+)(?:${END}|${THEN})`, (g) => set('WEEKLY', { byDay: several(g.w!) })) // "Gym mon wed fri 7am"
      || take(skip.includes('time') ? `(?:${each}) (?:morning|afternoon|evening|night)` : `(?:${each})(?= (?:morning|afternoon|evening|night)(?!\\p{L}))`, () => set('DAILY')) // which part of the day is read below
      || take(`(?:${each}) ?day|daily`, () => set('DAILY')) || take(`(?:${each}) week|weekly`, () => set('WEEKLY'))
      || take(`(?:${each}) month|monthly`, () => set('MONTHLY')) || take(`(?:${each}) year|yearly|annually`, () => set('YEARLY')));
    if (rule) {
      const r = rule as Rule;
      take('(?:for )?(?<n>\\d{1,3}) times', (g) => { r.count = Number(g.n); });
      const m = r.count ? null : /(?<![\p{L}\p{N}])(?:until|till|til)\s+/iu.exec(rest), end = m && dates(rest.slice(m.index + m[0].length), today).filter((d) => d.from === 0).sort((a, b) => b.to - a.to)[0];
      if (m && end) { r.until = dateOf(end.day).replaceAll('-', ''); cut(m.index, m.index + m[0].length + end.to); }
    }
  }

  // "in 20 minutes" is a time; "for 20 minutes" a length.
  if (!skip.includes('due') && !skip.includes('time')) take(`(?:in|after) (?<n>${NUMBER}) (?<u>min(?:ute)?|h(?:ou)?r)s?`, (g) => { const at = now + number(g.n!) * (/^m/i.test(g.u!) ? 1 : 60); q.due = today + Math.floor(at / 1440); q.time = at % 1440; });
  let hint: number | undefined; // "tonight" gives an hour, unless there is an exact one
  if (!skip.includes('due') && q.due === null) {
    const found = lastOf(dates(rest, today));
    if (found) {
      q.due = found.day; hint = found.time;
      const night = /night$/i.test(rest.slice(found.from, found.to)) && !skip.includes('time');
      cut(found.from, found.to - (night ? 5 : 0)); // "tonight" is today, and night
    }
  }
  if (!skip.includes('time') && q.time === null) {
    const HALF = '\\s*(?:[ap]m|[ap]\\.m\\.?)', at = '(?:at|@|from|by)\\s*', part = '(?<half>morning|afternoon|evening|night)(?!\\p{L})';
    const within = (g: Groups) => { const t = clockIn(g.h!, g.m, g.half!); if (t === null) return false; q.time = t; };
    void (take(`(?:from )?(?<h>\\d{1,2})(?:(?<c>[:.])(?<m>\\d\\d))?(?<a>${HALF})?\\s*(?:-|–|to|until|till)\\s*(?<h2>\\d{1,2})(?:(?<c2>[:.])(?<m2>\\d\\d))?(?<a2>${HALF})?`, (g) => {
      if (!g.a2 && !(g.m && g.m2) && g.c2 !== ':' && !(g.c === ':' && Number(g.m) % 5 === 0)) return false; // "10-10:30" is one, "2-3 lamps" and "John 3:16-18" are not
      const to = clockOf(g.h2!, g.m2, g.a2?.trim());
      let from = clockOf(g.h!, g.m, (g.a ?? g.a2)?.trim());
      if (to === null || from === null) return false;
      if (!g.a && g.a2 && from >= to) from = clockOf(g.h!, g.m, 'am')!; // 11 to 1 pm
      q.time = from;
      if (!skip.includes('minutes')) q.minutes = to > from ? to - from : to + 1440 - from;
    })
      || take(new RegExp(`(?<![\\p{L}\\p{N}.:/-])(?:${at})?(?<h>\\d{1,2})(?:[:.](?<m>\\d\\d))?\\s*(?:(?:in the|at|this)\\s+|${DONE}\\s*)${part}`, 'giu'), within)
      || take(new RegExp(`(?<=${DONE}\\s*|(?:in the|this)\\s+)${part},?\\s*(?:${at})?(?<h>\\d{1,2})(?:[:.](?<m>\\d\\d))?(?!${HALF}|\\s*[-–:.]?\\s*[\\p{L}\\p{N}])`, 'giu'), within)
      || take(`(?:${at})?(?<h>\\d{1,2})(?:[:.](?<m>\\d\\d))?(?<a>${HALF})`, (g) => { const t = clockOf(g.h!, g.m, g.a!.trim()); if (t === null) return false; q.time = t; })
      || take(`(?:${at})?(?<h>\\d{1,2}):(?<m>\\d\\d)`, (g) => { const t = clockOf(g.h!, g.m, undefined); if (t === null) return false; q.time = t; })
      || take(`(?:at|@)\\s*(?<h>\\d{1,2})(?:\\.(?<m>\\d\\d))?(?=[\\s${DONE},;!?]*(?:$|${DONE}|for ))`, (g) => { const t = clockOf(g.h!, g.m, undefined, true); if (t === null) return false; q.time = t; })
      || take('(?:at )?(?<w>half past|quarter past|quarter to) (?<h>\\d{1,2})', (g) => { const t = clockOf(g.h!, undefined, undefined, true); if (t === null) return false; q.time = t + (/half/i.test(g.w!) ? 30 : /past/i.test(g.w!) ? 15 : -15); })
      || take('(?:at )?(?:noon|midday)', () => { q.time = 720; })
      || take(new RegExp(`(?<=${DONE}\\s*)(?<half>morning|afternoon|evening|night)(?!\\p{L})`, 'giu'), (g) => { q.time = HALVES[g.half!.toLowerCase()]; })
      || take('(?:in the|(?<today>this)) (?<half>morning|afternoon|evening)', (g) => { q.time = HALVES[g.half!.toLowerCase()]; if (g.today) q.due ??= today; }));
    if (q.time !== null) take(new RegExp(`(?<=${DONE}\\s*)(?:in the\\s+)?${part}`, 'giu'), () => {}); // "tomorrow evening 7 pm"
    q.time ??= hint ?? null;
  }
  if (!skip.includes('minutes') && q.minutes === null) {
    const set = (n: number) => { if (n < 5 || n > 1440) return false; q.minutes = Math.round(n); };
    void (take('for (?:about )?(?:(?<half>half an? hour|an? half hour|half hour)|an hour(?<more> and a half)?)', (g) => set(g.half ? 30 : g.more ? 90 : 60))
      || take('(?:for (?:about )?)?(?<h>\\d{1,2})\\s*(?:hours?|hrs?|h)\\s*(?:and )?(?<m>\\d{1,2})\\s*(?:minutes?|mins?|m)?', (g) => set(Number(g.h) * 60 + Number(g.m)))
      || take('for (?:about )?(?<n>\\d{1,3}(?:\\.\\d+)?)\\s*(?<u>hours?|hrs?|h|minutes?|mins?|m)', (g) => set(Number(g.n) * (/^h/i.test(g.u!) ? 60 : 1)))
      || take('(?<n>\\d{1,3}(?:\\.\\d+)?)[ -]?(?<u>hours?|hrs?|minutes?|mins?)', (g) => set(Number(g.n) * (/^h/i.test(g.u!) ? 60 : 1))));
  }

  // Without a day: the first one that fits, and not an hour that is already over.
  const first = day === today && q.time !== null && q.time <= now ? today + 1 : day;
  if (rule) { q.rule = formatRule(rule); q.due = firstDay({ ...parseRule(q.rule)!, count: null }, q.due ?? first); }
  else if (q.time !== null && !skip.includes('due')) q.due ??= first;
  if (q.due === null) q.time = null;
  const title = rest.replace(/\s*\0(?:\s*\0)*(?:([,;.!?])|\s*)/g, (_, mark) => mark ?? ' ').replace(/\s+/g, ' ').replace(/,\s*(?=[,;.!?])/g, '').replace(/^[\s,;:–-]+|[\s,;–-]+$/g, '').replace(/^remind me to /i, '');
  // "Tomorrow buy milk" and "Remind me to buy milk" both leave "Buy milk".
  q.title = /^\s*\p{Lu}/u.test(line) ? title.charAt(0).toUpperCase() + title.slice(1) : title;
  return q;
}
