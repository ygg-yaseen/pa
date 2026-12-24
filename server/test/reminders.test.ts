import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, start, userDb } from './start.ts';

const { reminders } = await import('../apps/planner/reminders.ts');
const { callIn } = await import('../../shared/calls.ts');
start('planner');
const P = '/apps/planner', KOL = 'Asia/Kolkata', NOW = Date.parse('2026-12-25T08:00:00+05:30');
const timed = (start: string, end: string) => ({ all_day: false, start: `${start}:00+05:30`, end: `${end}:00+05:30`, time_zone: KOL });
const whole = (start: string, end = start) => ({ all_day: true, start, end, time_zone: KOL });
const calendar = async () => (await ok('GET', `${P}/meta`)).calendars[0].id as number;
const add = async (title: string, when: object, more: object = {}) => ok('POST', `${P}/events`, { calendar_id: await calendar(), title, when, ...more });
const task = (title: string, more: object) => ok('POST', `${P}/tasks`, { title, ...more });
const clear = async () => (await userDb()).query('delete from pl_event; delete from pl_task');
/** "Fri 09:50 Dentist: 10 – 10:30 am", with plain spaces */
const list = async (now = NOW, zone = KOL) => (await reminders(await userDb(), zone, now)).map((r) => {
  const at = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(r.at)).replace(',', '');
  return `${at} ${r.title}: ${r.text}`.replace(/[\u00a0\u2060]/g, (c) => (c === '\u00a0' ? ' ' : ''));
});

test('events: as the calendar says, or as they say themselves', async () => {
  await add('Dentist', timed('2026-12-25T10:00', '2026-12-25T10:30'), { location: 'City\nClinic' });
  await add('Flight', timed('2026-12-26T22:00', '2026-12-27T01:00'), { reminders: [0, 60, 1440, 2880] }); // two days before is over
  await add('Quiet', timed('2026-12-25T12:00', '2026-12-25T13:00'), { reminders: [] });
  await add('Over', timed('2026-12-25T07:00', '2026-12-25T07:30'));
  await add('Party', timed('2026-12-31T22:00', '2027-01-01T00:00'), { reminders: [10_080 - 720], location: 'https://example.com/map' });
  assert.deepEqual(await list(), [
    'Fri 25 09:50 Dentist: 10 – 10:30 am · City Clinic',
    'Fri 25 10:00 Party: Thu, 31 Dec, 10 pm – 12 am',
    'Fri 25 22:00 Flight: Tomorrow, from 10 pm',
    'Sat 26 21:00 Flight: From 10 pm',
    'Sat 26 22:00 Flight: From 10 pm',
  ]);
  await clear();
});

test('a link into a video call is found in the place or in the notes', async () => {
  const found = {
    'https://meet.google.com/abc-defg-hij': 'https://meet.google.com/abc-defg-hij',
    'Join Zoom Meeting\nhttps://us02web.zoom.us/j/123?pwd=aB1.\n\nFind your number: https://us02web.zoom.us/u/kd1': 'https://us02web.zoom.us/j/123?pwd=aB1',
    'Help <https://support.zoom.us/hc> or <a href="https://acme.zoom.us/j/9?pwd=x&amp;from=mail">join</a>': 'https://acme.zoom.us/j/9?pwd=x&from=mail',
    '(https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d)': 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d',
    'Options: https://teams.microsoft.com/meetingOptions/?id=1': undefined, 'https://acme.webex.com/acme/j.php?MTID=m1': 'https://acme.webex.com/acme/j.php?MTID=m1',
    'https://facetime.apple.com/join#v=1&p=a': 'https://facetime.apple.com/join#v=1&p=a', 'http://zoom.us/j/1': undefined, 'https://zoom.us.example.com/j/1': undefined,
    'https://example.com/zoom.us/j/1': undefined, 'https://maps.example.com/clinic': undefined, 'Room 4': undefined, 'https://zoom.us/download': undefined,
  };
  for (const [text, link] of Object.entries(found)) assert.equal(callIn(text), link, text);
  assert.equal(callIn(null, 'https://meet.jit.si/OurRoom'), 'https://meet.jit.si/OurRoom');

  await add('Stand-up', timed('2026-12-25T10:00', '2026-12-25T10:30'), { notes: 'Join: https://zoom.us/j/42' });
  await add('Lunch', timed('2026-12-25T13:00', '2026-12-25T14:00'), { location: 'https://maps.example.com/cafe' });
  assert.deepEqual((await reminders(await userDb(), KOL, NOW)).map((r) => [r.title, r.call]), [['Stand-up', 'https://zoom.us/j/42'], ['Lunch', undefined]]);
  await clear();
});

test('seconds are left out', async () => {
  await add('Odd', { all_day: false, start: '2026-12-25T09:15:40Z', end: '2026-12-25T10:20:10Z', time_zone: KOL }, { reminders: [1] });
  assert.deepEqual(await list(), ['Fri 25 14:44 Odd: 2:45 – 3:50 pm']);
  await clear();
});

test('whole days are reminded of only when they say so', async () => {
  await add('Birthday', whole('2026-12-27'));
  await add('Trip', whole('2026-12-27', '2026-12-29'), { reminders: [900, 0] });
  assert.deepEqual(await list(), ['Sat 26 09:00 Trip: Tomorrow until Tue, 29 Dec', 'Sun 27 00:00 Trip: Today until Tue, 29 Dec']);
  await clear();
});

test('a series: every time it happens, without what was taken out, and with what was moved', async () => {
  const at = (d: string) => `2026-12-${d}T03:30:00Z`;
  await add('Gym', timed('2026-12-21T09:00', '2026-12-21T10:00'), { rule: 'FREQ=DAILY;COUNT=9' });
  const { rows: [{ id }] } = await (await userDb()).query('select id from pl_event');
  await ok('DELETE', `${P}/events/${id}?${new URLSearchParams({ scope: 'one', origin: at('26') })}`);
  await ok('PATCH', `${P}/events/${id}`, { scope: 'one', origin: at('27'), when: timed('2026-12-27T18:00', '2026-12-27T19:00') });
  assert.deepEqual(await list(), ['Fri 25 08:50 Gym: 9 – 10 am', 'Sun 27 17:50 Gym: 6 – 7 pm', 'Mon 28 08:50 Gym: 9 – 10 am', 'Tue 29 08:50 Gym: 9 – 10 am']);
  const [first] = await reminders(await userDb(), KOL, NOW);
  assert.equal(first.path, `/planner/calendar?${new URLSearchParams({ date: '2026-12-25', event: String(id), origin: at('25') })}`);
  await clear();
});

test('tasks: at their time, and in the morning those that only have a day', async () => {
  await task('Call Sam', { due: '2026-12-25', due_time: '17:00' });
  await task('Pay rent', { due: '2026-12-26', due_time: '11:30', reminders: [1440, 30] });
  await task('Buy milk', { due: '2026-12-26' });
  await task('Water the plants', { due: '2026-12-26' });
  await task('Read', { due: '2026-12-27' });
  await task('Some day', {});
  await task('Late', { due: '2026-12-24' });
  const { id } = (await ok('GET', `${P}/tasks?from=2026-12-27&to=2026-12-27`))[0];
  assert.deepEqual(await list(), [
    'Fri 25 11:30 Pay rent: Due tomorrow at 11:30 am', 'Fri 25 17:00 Call Sam: Due at 5 pm',
    'Sat 26 09:00 2 tasks for today: Buy milk, Water the plants', 'Sat 26 11:00 Pay rent: Due at 11:30 am', 'Sun 27 09:00 Read: For today',
  ]);
  await ok('POST', `${P}/tasks/${id}/done`, { done: true });
  await ok('PATCH', `${P}/settings`, { task_reminder: '07:30', clock: '24' });
  assert.deepEqual((await list()).slice(1), ['Fri 25 17:00 Call Sam: Due at 17:00', 'Sat 26 07:30 2 tasks for today: Buy milk, Water the plants', 'Sat 26 11:00 Pay rent: Due at 11:30']);
  await ok('PATCH', `${P}/settings`, { task_reminder: null, clock: '12' });
  assert.equal((await list()).some((r) => r.includes('tasks for today')), false);
  await clear();
});

test('where somebody is counts, also when the clocks change', async () => {
  await add('Call', timed('2026-03-28T10:00', '2026-03-28T11:00'));
  await add('Fair', whole('2026-03-29'), { reminders: [0, 900] });
  assert.deepEqual(await list(Date.parse('2026-03-27T12:00:00Z'), 'Europe/Berlin'), ['Sat 28 05:20 Call: 5:30 – 6:30 am', 'Sat 28 09:00 Fair: Tomorrow', 'Sun 29 00:00 Fair: Today']);
  await clear();
});

test('not more than macOS can keep, soonest first', async () => {
  await add('Often', timed('2026-12-20T09:00', '2026-12-20T09:15'), { rule: 'FREQ=DAILY', reminders: [0, 5, 10] });
  const kept = await reminders(await userDb(), KOL, NOW);
  assert.equal(kept.length, 60);
  assert.deepEqual(kept.map((r) => r.at), kept.map((r) => r.at).toSorted());
  assert.equal(new Set(kept.map((r) => r.key)).size, 60);
  const now = await ok('GET', `${P}/reminders?zone=${encodeURIComponent(KOL)}`);
  assert.ok(now.every((r: { at: string }) => Date.parse(r.at) > Date.now()));
});
