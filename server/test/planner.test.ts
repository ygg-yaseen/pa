import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, ok, start, userDb } from './start.ts';

start('planner');
const P = '/apps/planner', KOL = 'Asia/Kolkata';
const timed = (start: string, end: string, time_zone = KOL) => ({ all_day: false, start, end, time_zone });
const whole = (start: string, end = start) => ({ all_day: true, start, end, time_zone: KOL });
const list = (from: string, to: string, zone = KOL): Promise<any[]> => ok('GET', `${P}/events?from=${from}&to=${to}&zone=${encodeURIComponent(zone)}`);
const short = (items: any[]) => items.map((i) => `${i.title} ${i.start.replace(':00.000Z', 'Z')}`);
let calendar = 0;
const add = async (title: string, when: object, more: object = {}) => ok('POST', `${P}/events`, { calendar_id: calendar, title, when, ...more });
const clear = async () => (await userDb()).query('delete from pl_event');

test('a new planner has one calendar and sensible settings', async () => {
  const meta = await ok('GET', `${P}/meta`);
  assert.equal(meta.calendars.length, 1);
  calendar = meta.calendars[0].id;
  assert.equal(meta.settings.default_calendar, calendar);
  await ok('PATCH', `${P}/settings`, { week_start: 1, clock: '24' });
  assert.equal((await ok('GET', `${P}/meta`)).settings.week_start, 1);
  assert.equal((await call('PATCH', `${P}/settings`, { day_start: '19:00' })).status, 400);
  assert.equal((await call('DELETE', `${P}/calendars/${calendar}`)).status, 409);
});

test('single events: add, find by day, change, delete and undo', async () => {
  const late = await add('Dinner', timed('2026-12-25T20:00:00+05:30', '2026-12-26T00:30:00+05:30'), { location: 'Kochi' });
  await add('Holiday', whole('2026-12-25', '2026-12-27'));
  assert.deepEqual(short(await list('2026-12-25', '2026-12-25')), ['Holiday 2026-12-25', 'Dinner 2026-12-25T14:30Z']);
  assert.deepEqual(short(await list('2026-12-26', '2026-12-26')), ['Holiday 2026-12-25', 'Dinner 2026-12-25T14:30Z']); // it runs past midnight
  assert.deepEqual(short(await list('2026-12-27', '2026-12-27')), ['Holiday 2026-12-25']);
  assert.deepEqual(await list('2026-12-28', '2026-12-28'), []);
  assert.equal((await list('2026-12-27', '2026-12-27'))[0].end, '2026-12-27');

  const moved = await ok('PATCH', `${P}/events/${late.id}`, { title: 'Late dinner', when: timed('2026-12-28T20:00:00+05:30', '2026-12-28T21:00:00+05:30') });
  const [now] = await list('2026-12-28', '2026-12-28');
  assert.deepEqual([now.title, now.location, now.start], ['Late dinner', 'Kochi', '2026-12-28T14:30:00.000Z']);
  await ok('POST', `${P}/undo`, moved);
  assert.deepEqual(await list('2026-12-28', '2026-12-28'), []);
  assert.equal((await call('POST', `${P}/undo`, moved)).status, 410);

  const gone = await ok('DELETE', `${P}/events/${late.id}`);
  assert.equal((await list('2026-12-25', '2026-12-25')).length, 1);
  assert.equal((await call('PATCH', `${P}/events/${late.id}`, { title: 'x' })).status, 404);
  await ok('POST', `${P}/undo`, gone);
  assert.equal((await list('2026-12-25', '2026-12-25')).length, 2);
  // too late to undo once somebody has changed it again
  const first = await ok('PATCH', `${P}/events/${late.id}`, { title: 'A' });
  await ok('PATCH', `${P}/events/${late.id}`, { title: 'B' });
  assert.equal((await call('POST', `${P}/undo`, first)).status, 409);
});

test('wrong events are refused', async () => {
  const bad = async (o: object) => (await call('POST', `${P}/events`, { calendar_id: calendar, title: 'x', when: whole('2026-12-25'), ...o })).status;
  assert.equal(await bad({ when: whole('2026-12-25', '2026-12-24') }), 400);
  assert.equal(await bad({ when: timed('2026-12-25T10:00:00Z', '2026-12-25T09:00:00Z') }), 400);
  assert.equal(await bad({ when: { ...whole('2026-12-25'), time_zone: 'Mars/Base' } }), 400);
  assert.equal(await bad({ rule: 'FREQ=HOURLY' }), 400);
  assert.equal(await bad({ calendar_id: 999 }), 404);
  assert.equal(await bad({ colour: 'red' }), 400);
  assert.equal((await call('GET', `${P}/events?from=2026-01-01&to=2028-01-01&zone=UTC`)).status, 400);
});

test('a repeating event keeps its time on the clock when clocks change', async () => {
  await clear();
  await add('Call', timed('2027-03-01T14:00:00Z', '2027-03-01T15:00:00Z', 'America/New_York'), { rule: 'FREQ=WEEKLY' }); // 9:00 in New York
  assert.deepEqual(short(await list('2027-03-01', '2027-03-31')), ['Call 2027-03-01T14:00Z', 'Call 2027-03-08T14:00Z', 'Call 2027-03-15T13:00Z', 'Call 2027-03-22T13:00Z', 'Call 2027-03-29T13:00Z']);
});

/** Wednesdays from 2 December 2026, 10:00 to 11:00 in India (04:30 UTC). */
async function wednesdays(rule = 'FREQ=WEEKLY;BYDAY=WE') { await clear(); return (await add('Yoga', timed('2026-12-02T10:00:00+05:30', '2026-12-02T11:00:00+05:30'), { rule })).id as number; }
const all = async () => short(await list('2026-12-01', '2027-01-15'));
const plain = ['Yoga 2026-12-02T04:30Z', 'Yoga 2026-12-09T04:30Z', 'Yoga 2026-12-16T04:30Z', 'Yoga 2026-12-23T04:30Z', 'Yoga 2026-12-30T04:30Z', 'Yoga 2027-01-06T04:30Z', 'Yoga 2027-01-13T04:30Z'];
const with_ = (changes: Record<number, string | null>) => plain.map((p, i) => (i in changes ? changes[i] : p)).filter(Boolean);

test('changing one occurrence leaves the others alone', async () => {
  const id = await wednesdays();
  assert.deepEqual(await all(), plain);
  const a = await ok('PATCH', `${P}/events/${id}`, { scope: 'one', origin: '2026-12-16T04:30:00Z', title: 'Long yoga', when: timed('2026-12-17T09:00:00+05:30', '2026-12-17T11:00:00+05:30') });
  assert.deepEqual(await all(), with_({ 2: 'Long yoga 2026-12-17T03:30Z' }));
  const item = (await list('2026-12-17', '2026-12-17'))[0];
  assert.deepEqual([item.event, item.origin, item.changed, item.repeats], [id, '2026-12-16T04:30:00Z', true, true]);
  await ok('DELETE', `${P}/events/${id}?scope=one&origin=2026-12-23T04:30:00Z`);
  assert.deepEqual(await all(), with_({ 2: 'Long yoga 2026-12-17T03:30Z', 3: null }));
  assert.equal((await call('PATCH', `${P}/events/${id}`, { scope: 'one', origin: '2026-12-23T04:30:00Z', title: 'x' })).status, 404);
  assert.equal((await call('PATCH', `${P}/events/${id}`, { scope: 'one', origin: '2026-12-24T04:30:00Z', title: 'x' })).status, 404);
  assert.equal((await call('POST', `${P}/undo`, a)).status, 409);
  // an occurrence moved far away is found there, even after the series has ended
  await ok('DELETE', `${P}/events/${id}?scope=following&origin=2026-12-30T04:30:00Z`);
  await ok('PATCH', `${P}/events/${id}`, { scope: 'one', origin: '2026-12-09T04:30:00Z', when: timed('2027-06-01T10:00:00+05:30', '2027-06-01T11:00:00+05:30') });
  assert.deepEqual(short(await list('2027-06-01', '2027-06-01')), ['Yoga 2027-06-01T04:30Z']);
});

test('this and the following: the series splits, and later changes move along', async () => {
  for (const [rule, last] of [['FREQ=WEEKLY;BYDAY=WE', 7], ['FREQ=WEEKLY;BYDAY=WE;COUNT=6', 6], ['FREQ=WEEKLY;BYDAY=WE;UNTIL=20270106', 6]] as const) {
    const id = await wednesdays(rule), before = plain.slice(0, last);
    assert.deepEqual(await all(), before, rule);
    await ok('PATCH', `${P}/events/${id}`, { scope: 'one', origin: '2026-12-30T04:30:00Z', location: 'Beach' });
    await ok('DELETE', `${P}/events/${id}?scope=one&origin=2027-01-06T04:30:00Z`);
    const kept = before.filter((x) => !x.includes('2027-01-06'));
    assert.deepEqual(await all(), kept, rule);
    const done = await ok('PATCH', `${P}/events/${id}`, { scope: 'following', origin: '2026-12-16T04:30:00Z', title: 'Gym' });
    assert.deepEqual(await all(), kept.map((x, i) => (i < 2 ? x : x.replace('Yoga', 'Gym'))), rule);
    const items = await list('2026-12-01', '2027-01-15');
    assert.equal(new Set(items.map((i) => i.event)).size, 2);
    assert.equal(items.find((i) => i.start.startsWith('2026-12-30')).location, 'Beach');
    await ok('POST', `${P}/undo`, done);
    assert.deepEqual(await all(), kept, rule);
    assert.equal(new Set((await list('2026-12-01', '2027-01-15')).map((i) => i.event)).size, 1);
  }
});

test('all of them: days, times and earlier changes follow', async () => {
  const id = await wednesdays();
  await ok('DELETE', `${P}/events/${id}?scope=one&origin=2026-12-09T04:30:00Z`);
  await ok('PATCH', `${P}/events/${id}`, { scope: 'one', origin: '2026-12-23T04:30:00Z', title: 'Yoga with Asha' });
  // Wednesday 16 at 10:00 becomes Thursday 17 at 18:00
  const done = await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2026-12-16T04:30:00Z', location: 'Studio', when: timed('2026-12-17T18:00:00+05:30', '2026-12-17T19:30:00+05:30') });
  assert.deepEqual(await all(), ['Yoga 2026-12-03T12:30Z', 'Yoga 2026-12-17T12:30Z', 'Yoga with Asha 2026-12-24T12:30Z', 'Yoga 2026-12-31T12:30Z', 'Yoga 2027-01-07T12:30Z', 'Yoga 2027-01-14T12:30Z']);
  const items = await list('2026-12-01', '2027-01-15');
  assert.ok(items.every((i) => i.location === 'Studio' && i.rule === 'FREQ=WEEKLY;BYDAY=TH'));
  await ok('POST', `${P}/undo`, done);
  assert.deepEqual(await all(), with_({ 1: null, 3: 'Yoga with Asha 2026-12-23T04:30Z' }));

  // to an all-day event and back
  await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2026-12-16T04:30:00Z', when: whole('2026-12-16') });
  assert.deepEqual((await all()).slice(0, 3), ['Yoga 2026-12-02', 'Yoga 2026-12-16', 'Yoga with Asha 2026-12-23']);
  await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2026-12-16', when: timed('2026-12-16T10:00:00+05:30', '2026-12-16T11:00:00+05:30') });
  assert.deepEqual(await all(), with_({ 1: null, 3: 'Yoga with Asha 2026-12-23T04:30Z' }));

  // another repeat, then none
  await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2026-12-16T04:30:00Z', rule: 'FREQ=MONTHLY;COUNT=2' });
  assert.deepEqual(await all(), ['Yoga 2026-12-02T04:30Z', 'Yoga 2027-01-02T04:30Z']);
  await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2027-01-02T04:30:00Z', rule: null });
  assert.deepEqual(await all(), ['Yoga 2027-01-02T04:30Z']);
});

test('all of them, from an occurrence that is unlike the others', async () => {
  const id = await wednesdays();
  // One of them lasts all day. Moving that one, and all with it, leaves the others on their hour.
  await ok('PATCH', `${P}/events/${id}`, { scope: 'one', origin: '2026-12-16T04:30:00Z', when: whole('2026-12-16') });
  await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2026-12-16T04:30:00Z', when: whole('2026-12-17') });
  assert.deepEqual((await all()).slice(0, 4), ['Yoga 2026-12-03T04:30Z', 'Yoga 2026-12-10T04:30Z', 'Yoga 2026-12-17', 'Yoga 2026-12-24T04:30Z']);
  // Giving it an hour gives them all that hour.
  await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2026-12-17T04:30:00Z', when: timed('2026-12-17T18:00:00+05:30', '2026-12-17T20:00:00+05:30') });
  assert.deepEqual((await all()).slice(0, 4), ['Yoga 2026-12-03T12:30Z', 'Yoga 2026-12-10T12:30Z', 'Yoga 2026-12-17T12:30Z', 'Yoga 2026-12-24T12:30Z']);
  // Without saying which one is meant, nothing changes.
  assert.equal((await call('PATCH', `${P}/events/${id}`, { scope: 'all', title: 'Lost' })).status, 404);
});

test('moving one weekday of several, and deleting the rest', async () => {
  await clear();
  const { id } = await add('Run', timed('2026-12-07T06:00:00+05:30', '2026-12-07T07:00:00+05:30'), { rule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR' });
  await ok('PATCH', `${P}/events/${id}`, { scope: 'all', origin: '2026-12-16T00:30:00Z', when: timed('2026-12-17T06:00:00+05:30', '2026-12-17T07:00:00+05:30') });
  assert.deepEqual((await list('2026-12-01', '2026-12-20')).map((i) => i.start.slice(8, 10)), ['07', '10', '11', '14', '17', '18']);
  const done = await ok('DELETE', `${P}/events/${id}?scope=following&origin=2026-12-14T00:30:00Z`);
  assert.deepEqual((await list('2026-12-01', '2027-12-01')).map((i) => i.start.slice(8, 10)), ['07', '10', '11']);
  await ok('POST', `${P}/undo`, done);
  assert.equal((await list('2026-12-01', '2026-12-20')).length, 6);
  for (const d of ['07', '10', '11']) await ok('DELETE', `${P}/events/${id}?scope=one&origin=2026-12-${d}T00:30:00Z`);
  await ok('DELETE', `${P}/events/${id}?scope=following&origin=2026-12-14T00:30:00Z`); // nothing is left before it, so all of it goes
  assert.deepEqual(await list('2026-12-01', '2027-12-01'), []);
});

test('search finds a series once, what comes next first', async () => {
  await clear();
  await add('Dentist', timed('2020-01-10T10:00:00Z', '2020-01-10T11:00:00Z'), { notes: 'Dr. 100% Rao_k' });
  await add('Dentist again', timed('2099-01-10T10:00:00Z', '2099-01-10T11:00:00Z'));
  await add('Dentist bill', whole('2021-01-01'), { rule: 'FREQ=MONTHLY' });
  const found = (await ok('GET', `${P}/search?q=dentist`)).events;
  assert.deepEqual(found.map((i: any) => i.title), ['Dentist bill', 'Dentist again', 'Dentist']);
  assert.ok(found[0].start >= new Date(Date.now() - 864e5).toISOString().slice(0, 10));
  assert.equal((await ok('GET', `${P}/search?q=${encodeURIComponent('100% rao_K')}`)).events.length, 1);
  assert.equal((await ok('GET', `${P}/search?q=${encodeURIComponent('100_')}`)).events.length, 0);
});

test('a calendar that can only be read cannot be changed, and deleting one removes its events', async () => {
  await clear();
  const { id } = await ok('POST', `${P}/calendars`, { name: 'Work', color: '#008A17' });
  const e = await add('Meeting', whole('2026-12-25'), { calendar_id: id });
  await (await userDb()).query('update pl_calendar set writable=false where id=$1', [id]);
  assert.equal((await call('PATCH', `${P}/events/${e.id}`, { title: 'x' })).status, 403);
  assert.equal((await call('DELETE', `${P}/events/${e.id}`)).status, 403);
  const other = await add('Mine', whole('2026-12-25'));
  assert.equal((await call('PATCH', `${P}/events/${other.id}`, { calendar_id: id })).status, 403);
  await ok('DELETE', `${P}/calendars/${id}`);
  assert.deepEqual(short(await list('2026-12-25', '2026-12-25')), ['Mine 2026-12-25']);
});

test('random changes to random series: nothing else moves, and undo restores everything', async () => {
  const rules = ['FREQ=DAILY;INTERVAL=3', 'FREQ=WEEKLY;BYDAY=TU,SA', 'FREQ=MONTHLY;BYDAY=2TU', 'FREQ=MONTHLY;BYMONTHDAY=-1', 'FREQ=DAILY;COUNT=30', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;UNTIL=20270301'];
  let n = 7;
  const pick = (k: number) => { n = (n * 48271) % 2147483647; return n % k; };
  const range = () => list('2026-11-01', '2027-06-30');
  for (const rule of rules) for (const allDay of [false, true]) {
    await clear();
    const { id } = await add('S', allDay ? whole('2026-11-03', '2026-11-04') : timed('2026-11-03T21:00:00+05:30', '2026-11-04T01:00:00+05:30'), { rule });
    let now = await range();
    for (let step = 0; step < 6; step++) {
      const series = now.filter((i) => i.event === id && i.origin);
      if (series.length < 4) break;
      const at = series[1 + pick(series.length - 1)], scope = (['one', 'following', 'all'] as const)[pick(3)], title = `T${step}`;
      const done = await ok('PATCH', `${P}/events/${at.event}`, { scope, origin: at.origin, title });
      const next = await range();
      assert.deepEqual(next.map((i) => i.start), now.map((i) => i.start), `${rule} ${scope}: the days stay`);
      const touched = next.filter((i) => i.title === title).length;
      if (scope === 'one') assert.equal(touched, 1);
      await ok('POST', `${P}/undo`, done);
      assert.deepEqual(await range(), now, `${rule} ${scope}: undo`);
      const gone = await ok('DELETE', `${P}/events/${at.event}?scope=${scope}&origin=${at.origin}`);
      const left = await range(), later = now.filter((i) => i.event === at.event && (scope === 'all' || (scope === 'one' ? i.origin === at.origin : i.origin >= at.origin)));
      assert.deepEqual(left.map((i) => i.start), now.filter((i) => !later.includes(i)).map((i) => i.start), `${rule} ${scope}: delete`);
      await ok('POST', `${P}/undo`, gone);
      assert.deepEqual(await range(), now, `${rule} ${scope}: undo delete`);
      await ok('PATCH', `${P}/events/${at.event}`, { scope: 'one', origin: at.origin, title: 'changed' });
      now = await range();
    }
  }
});
