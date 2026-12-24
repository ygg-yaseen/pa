// Things are changed at random, in PA, in Google or in both at the same time, with a line that breaks now and then.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { google, insert, patch, remove } from './google.ts';
import { agree, call, connect, DAY, days, equal, events, here, idOf, ME, ok, P, setUp, settle, sync, there, timed, zone } from './google-side.ts';

setUp(connect);
const { SEED = '20261225', ROUNDS = '40' } = process.env;

const rules = ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,WE,FR', 'FREQ=DAILY;INTERVAL=2;COUNT=9', 'FREQ=WEEKLY;UNTIL=20270115', 'FREQ=MONTHLY;BYDAY=2TU'];
let seed = Number(SEED), n = 0;
const rnd = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * max); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const at = (day: number, hour: number) => new Date(Date.parse('2026-12-01T00:00:00Z') + day * DAY + hour * 3_600_000).toISOString();
const when = () => { const d = rnd(40), h = rnd(20), l = 1 + rnd(4); return rnd(4) ? timed(at(d, h), at(d, h + l)) : days(at(d, 0).slice(0, 10), at(d + rnd(3), 0).slice(0, 10)); };
const change = (): Record<string, any> => {
  const o: Record<string, unknown> = {};
  if (rnd(2)) o.title = `t${++n}`;
  if (!rnd(3)) o.notes = pick([null, 'a', 'b\nc']);
  if (!rnd(4)) o.color = pick([null, 1, 11]);
  if (!rnd(4)) o.reminders = pick([null, [], [5], [0, 60]]);
  if (!rnd(4)) o.busy = Boolean(rnd(2));
  return !rnd(2) || !Object.keys(o).length ? { ...o, ...when() } : o;
};
const seen = async () => { const id = await idOf(ME); return (await events('2026-12-01', '2027-01-20')).filter((e: any) => e.calendar_id === id && /^t\d/.test(e.title)); };

const undos: string[] = [];
async function inPa() {
  const all = await seen(), kind = rnd(10);
  if (kind < 3 || !all.length) { await ok('POST', `${P}/events`, { calendar_id: await idOf(ME), title: `t${++n}`, ...when(), ...(rnd(2) ? { rule: pick(rules) } : {}) }); return; }
  if (kind === 9 && undos.length) { await call('POST', `${P}/undo`, { undo: undos.pop() }); return; }
  const e = pick<any>(all), scope = e.repeats ? pick(['one', 'one', 'following', 'all']) : 'all';
  const r = kind < 7
    ? await call('PATCH', `${P}/events/${e.event}`, { origin: e.origin, scope, ...change(), ...(scope !== 'one' && e.repeats && !rnd(5) ? { rule: pick([...rules, null]) } : {}) })
    : await call('DELETE', `${P}/events/${e.event}?${new URLSearchParams({ scope, ...(e.origin ? { origin: e.origin } : {}) })}`);
  assert.ok(r.status < 500, JSON.stringify(r.data));
  if (r.status < 300) undos.push(r.data.undo);
}

/** The same kind of change, the way Google writes it. */
const written = ({ title, notes, color, busy, reminders, when: w, ...rest }: Record<string, any>) => JSON.parse(JSON.stringify({
  summary: title, description: notes, colorId: color && String(color), transparency: busy === undefined ? undefined : busy ? 'opaque' : 'transparent',
  reminders: reminders === undefined ? undefined : reminders ? { useDefault: false, overrides: reminders.map((minutes: number) => ({ method: 'popup', minutes })) } : { useDefault: true, overrides: null },
  start: w && (w.all_day ? { date: w.start, dateTime: null, timeZone: null } : { dateTime: w.start, timeZone: zone, date: null }),
  end: w && (w.all_day ? { date: new Date(Date.parse(w.end) + DAY).toISOString().slice(0, 10), dateTime: null, timeZone: null } : { dateTime: w.end, timeZone: zone, date: null }),
  ...rest,
}));
async function inGoogle() {
  const all = [...google.calendars.get(ME)!.events.values()].filter((e) => e.status !== 'cancelled' && !e.recurringEventId && /^t\d/.test(e.summary ?? '')), kind = rnd(8);
  if (kind < 2 || !all.length) { insert(ME, written({ title: `t${++n}`, ...when(), ...(rnd(2) ? { recurrence: [`RRULE:${pick(rules.filter((r) => !r.includes('UNTIL')))}`] } : {}) })); return; }
  const e = pick(all);
  let id = e.id;
  if (e.recurrence && rnd(2)) {
    const one = (await seen()).filter((x: any) => x.origin && x.title === e.summary);
    if (!one.length) return;
    id = `${e.id}_${pick<any>(one).origin.replace(/[-:]/g, '')}`;
  }
  try { if (kind < 6) patch(ME, id, written(change())); else remove(ME, id); } catch (x) { if (!('reason' in (x as object))) throw x; } // it may be gone already
}

/** Until nothing is waiting any more. */
async function finish(note: string) {
  google.failures = [];
  await settle(); await settle();
  const s = await settle();
  assert.deepEqual([s.problem, s.waiting, s.refused], [null, 0, []], note);
}
async function play(who: 'pa' | 'google' | 'both') {
  await finish('what the last test left');
  for (let round = 0; round < Number(ROUNDS); round++) {
    const note = `(${who}, seed ${SEED}, round ${round})`;
    google.onMove = rnd(2) ? 'drop' : 'keep';
    for (let i = rnd(4); i >= 0; i--) await (who === 'pa' || (who === 'both' && rnd(2)) ? inPa() : inGoogle());
    if (!rnd(6)) google.failures.push({ status: 0, reason: '', match: /^(POST|PATCH|DELETE)/, after: Boolean(rnd(2)) });
    google.oldestToken = rnd(12) ? 0 : Infinity;
    if (rnd(3)) await sync();
    google.oldestToken = 0;
    if (rnd(3)) continue;
    const pa = await here(), its = there(), asked = google.requests.length;
    await finish(note);
    await agree(ME, note);
    // When nobody else has changed anything, nobody finds anything changed.
    if (who === 'pa') equal(await here(), pa, `PA before and after ${note}`);
    if (who === 'google') { equal(there(), its, `Google before and after ${note}`); assert.deepEqual(google.requests.slice(asked).filter((r) => !r.startsWith('GET')), [], note); }
  }
}
test('changes in PA arrive in Google as they are', () => play('pa'));
test('changes in Google arrive in PA as they are, and PA sends nothing back', () => play('google'));
test('changes on both sides at the same time: in the end both show the same', () => play('both'));
