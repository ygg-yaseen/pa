import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, ok, start, userDb } from './start.ts';

const { streaks } = await import('../apps/planner/habits.ts');
const { reminders } = await import('../apps/planner/reminders.ts');
const { dayOf } = await import('../../shared/days.ts');
start('planner');
const P = '/apps/planner', KOL = 'Asia/Kolkata', FRI = '2026-12-25';
const every = { color: '#00b894', days: [0, 1, 2, 3, 4, 5, 6], times: null, remind_at: null };
const add = async (name: string, more: object = {}): Promise<number> => (await ok('POST', `${P}/habits`, { name, ...every, ...more })).id;
const list = (from = '2026-12-20', to = '2026-12-26', today = FRI): Promise<any[]> => ok('GET', `${P}/habits?from=${from}&to=${to}&today=${today}`);
const tick = (id: number, day: string, done = true) => ok('PUT', `${P}/habits/${id}/days/${day}`, { done });
const ticks = (...days: string[]) => new Set(days.map(dayOf));
const run = (from: string, n: number) => new Set(Array.from({ length: n }, (_, i) => dayOf(from) + i));

test('streaks: day by day', () => {
  const daily = { days: every.days, times: null }, work = { days: [1, 2, 3, 4, 5], times: null }, on = dayOf(FRI);
  assert.deepEqual(streaks(daily, new Set(), on, 0), { streak: 0, best: 0 });
  assert.deepEqual(streaks(daily, run('2026-12-21', 5), on, 0), { streak: 5, best: 5 });
  assert.deepEqual(streaks(daily, run('2026-12-21', 4), on, 0), { streak: 4, best: 4 }); // today is not over yet
  assert.deepEqual(streaks(daily, run('2026-12-14', 10), on, 0), { streak: 0, best: 10 }); // yesterday was missed
  assert.deepEqual(streaks(work, new Set([...run('2026-12-14', 5), ...run('2026-12-21', 5)]), on, 0), { streak: 10, best: 10 }); // the weekend does not matter
  assert.deepEqual(streaks(work, ticks('2026-12-19', '2026-12-20'), dayOf('2026-12-20'), 0), { streak: 0, best: 0 }); // nor does what was done then
  assert.deepEqual(streaks(daily, ticks('2026-12-25', '2026-12-26'), on, 0), { streak: 1, best: 1 }); // the future does not count
});

test('streaks: so often a week', () => {
  const h = { days: null, times: 2 }, on = dayOf(FRI);
  const three = ticks('2026-12-07', '2026-12-09', '2026-12-13', '2026-12-16', '2026-12-21');
  assert.deepEqual(streaks(h, three, on, 0), { streak: 2, best: 2 }); // weeks from Sunday; this one can still be made
  assert.deepEqual(streaks(h, three, on, 1), { streak: 0, best: 1 }); // weeks from Monday: the 13th belongs to the week before
  assert.deepEqual(streaks(h, new Set([...three, dayOf('2026-12-25')]), on, 0), { streak: 3, best: 3 });
});

test('habits: add, tick, change and delete', async () => {
  const read = await add('Read'), gym = await add('Gym', { days: null, times: 3 });
  await tick(read, '2026-12-24'); await tick(read, FRI); await tick(read, FRI); await tick(read, '2026-12-13'); await tick(gym, '2026-12-22');
  let [a, b] = await list();
  assert.deepEqual(a, { id: read, name: 'Read', ...every, done: ['2026-12-24', FRI].map(dayOf), streak: 2, best: 2 });
  assert.deepEqual([b.times, b.days, b.done, b.streak], [3, null, [dayOf('2026-12-22')], 0]);
  await tick(read, FRI, false);
  await ok('PUT', `${P}/habits/${read}`, { name: 'Read a book', ...every, days: [5, 1, 5], remind_at: '20:30' });
  [a, b] = await list();
  assert.deepEqual([a.name, a.days, a.remind_at, a.done], ['Read a book', [1, 5], '20:30', [dayOf('2026-12-24')]]);
  for (const wrong of [{ days: null }, { times: 2 }, { days: [] }, { days: [7] }, { days: null, times: 8 }, { name: ' ' }, { color: 'red' }, { remind_at: '25:00' }]) {
    assert.equal((await call('POST', `${P}/habits`, { name: 'Wrong', ...every, ...wrong })).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await call('PUT', `${P}/habits/999/days/${FRI}`, { done: true })).status, 404);
  assert.equal((await call('PUT', `${P}/habits/${read}/days/2026-13-01`, { done: true })).status, 400);
  await ok('DELETE', `${P}/habits/${read}`);
  assert.equal((await call('DELETE', `${P}/habits/${read}`)).status, 404);
  assert.equal((await list()).length, 1);
  await ok('DELETE', `${P}/habits/${gym}`);
});

test('reminders of habits, until they are done', async () => {
  const now = Date.parse('2026-12-25T18:00:00+05:30'), said = async () => (await reminders(await userDb(), KOL, now)).map((r) => `${r.at.slice(0, 16)} ${r.title}: ${r.text}`);
  const read = await add('Read', { remind_at: '20:00' }), walk = await add('Walk', { remind_at: '20:00', days: [5] }), swim = await add('Swim', { remind_at: '07:30', days: null, times: 1 });
  assert.deepEqual((await said()).slice(0, 4), ['2026-12-25T14:30 2 habits for today: Read, Walk', '2026-12-26T02:00 Swim: Habit for today', '2026-12-26T14:30 Read: Habit for today', '2026-12-27T02:00 Swim: Habit for today']);
  await tick(read, FRI); await tick(swim, '2026-12-21');
  assert.deepEqual((await said()).slice(0, 3), ['2026-12-25T14:30 Walk: Habit for today', '2026-12-26T14:30 Read: Habit for today', '2026-12-27T02:00 Swim: Habit for today']); // swimming is done for this week
  assert.ok((await said()).every((r) => r < '2027-01-01'));
  for (const id of [read, walk, swim]) await ok('DELETE', `${P}/habits/${id}`);
});
