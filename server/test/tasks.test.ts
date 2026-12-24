import { call, ok, start, userDb } from './start.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

start('planner');
const P = '/apps/planner', today = '2026-12-25';
const open = (): Promise<any[]> => ok('GET', `${P}/tasks?open=1`);
const short = (list: any[]) => list.map((t) => `${t.parent_id ? '  ' : ''}${t.title}${t.due ? ` ${t.due}` : ''}${t.due_time ? ` ${t.due_time}` : ''}${t.done_at ? ' ✓' : ''}`);
const add = (title: string, o: object = {}): Promise<{ id: number; undo: string }> => ok('POST', `${P}/tasks`, { title, ...o });
const clear = async () => (await userDb()).query('delete from pl_task');
const finish = (id: number, done = true, day = today): Promise<{ undo: string; next: string | null }> => ok('POST', `${P}/tasks/${id}/done`, { done, today: day });

test('tasks: add, change, finish, delete and undo', async () => {
  const { lists } = await ok('GET', `${P}/meta`);
  assert.deepEqual(lists.map((l: any) => [l.name, l.open]), [['My tasks', 0]]);
  const a = await add('Buy milk', { due: today, due_time: '18:30', priority: 2, minutes: 15 });
  await add('Call mum');
  assert.deepEqual(short(await open()), ['Buy milk 2026-12-25 18:30', 'Call mum']);
  assert.equal((await ok('GET', `${P}/meta`)).lists[0].open, 2);
  const [milk] = await ok('GET', `${P}/tasks?from=2026-12-25&to=2026-12-25`);
  assert.deepEqual([milk.priority, milk.minutes, milk.reminders, milk.rule], [2, 15, null, null]);

  await ok('PATCH', `${P}/tasks/${a.id}`, { due: null }); // without a day there is no time either
  assert.deepEqual(short(await open()), ['Buy milk', 'Call mum']);
  const done = await finish(a.id);
  assert.deepEqual(short(await open()), ['Call mum']);
  assert.deepEqual(short(await ok('GET', `${P}/tasks/finished`)), ['Buy milk ✓']);
  await ok('POST', `${P}/undo`, done);
  assert.deepEqual(short(await open()), ['Buy milk', 'Call mum']);
  const gone = await ok('DELETE', `${P}/tasks/${a.id}`);
  assert.deepEqual(short(await open()), ['Call mum']);
  await ok('POST', `${P}/undo`, gone);
  assert.deepEqual(short(await open()), ['Buy milk', 'Call mum']);
  assert.deepEqual((await ok('GET', `${P}/search?q=milk`)).tasks.length, 1);
});

test('several tasks move at once, and back again', async () => {
  await clear();
  const [a, b, c] = [await add('A', { due: '2026-12-01', due_time: '09:00' }), await add('B', { due: '2026-12-02' }), await add('C', { due: '2026-12-03' })];
  await finish(c.id);
  const moved = await ok('POST', `${P}/tasks/move`, { ids: [a.id, b.id, c.id], due: today });
  assert.deepEqual(short(await open()), ['A 2026-12-25 09:00', 'B 2026-12-25']);
  assert.deepEqual(short(await ok('GET', `${P}/tasks/finished`)), ['C 2026-12-03 ✓']);
  await ok('POST', `${P}/undo`, moved);
  assert.deepEqual(short(await open()), ['A 2026-12-01 09:00', 'B 2026-12-02']);
});

test('steps belong to their task', async () => {
  await clear();
  const trip = await add('Plan the trip', { steps: [{ title: 'Book the train' }, { title: 'Pack' }] });
  assert.deepEqual(short(await open()), ['Plan the trip', '  Book the train', '  Pack']);
  const [, train] = await open();
  await finish(train.id);
  assert.deepEqual(short(await open()), ['Plan the trip', '  Book the train ✓', '  Pack']);
  await finish(trip.id);
  assert.deepEqual(await open(), []);
  assert.deepEqual(short(await ok('GET', `${P}/tasks/finished?limit=1`)), ['Plan the trip ✓', '  Book the train ✓', '  Pack ✓']);
  await finish(trip.id, false); // the step that was finished before stays finished
  assert.deepEqual(short(await open()), ['Plan the trip', '  Book the train ✓', '  Pack']);
  assert.equal((await call('POST', `${P}/tasks`, { title: 'x', parent_id: train.id })).status, 400);
  // the editor sends the steps as they should be
  const changed = await ok('PATCH', `${P}/tasks/${trip.id}`, { title: 'Plan the big trip', steps: [{ title: 'Ask for leave' }, { id: train.id, title: 'Book the night train', done: false }] });
  assert.deepEqual(short(await open()), ['Plan the big trip', '  Ask for leave', '  Book the night train']);
  assert.deepEqual(short((await ok('GET', `${P}/search?q=night%20trip`)).tasks), ['Plan the big trip', '  Ask for leave', '  Book the night train']);
  await ok('POST', `${P}/undo`, changed);
  assert.deepEqual(short(await open()), ['Plan the trip', '  Book the train ✓', '  Pack']);
  await ok('DELETE', `${P}/tasks/${trip.id}`);
  assert.deepEqual(await open(), []);
});

test('a repeating task comes back, steps included', async () => {
  await clear();
  const bins = await add('Bins out', { due: '2026-12-23', due_time: '20:00', rule: 'FREQ=WEEKLY', steps: [{ title: 'Paper' }] });
  const done = await finish(bins.id);
  assert.equal(done.next, '2026-12-30');
  assert.deepEqual(short(await open()), ['Bins out 2026-12-30 20:00', '  Paper']);
  await ok('POST', `${P}/undo`, done);
  assert.deepEqual(short(await open()), ['Bins out 2026-12-23 20:00', '  Paper']);
  // put off once, it still goes back to Wednesdays
  await ok('PATCH', `${P}/tasks/${bins.id}`, { due: '2026-12-26' });
  await finish(bins.id, true, '2026-12-26');
  assert.deepEqual(short(await open()), ['Bins out 2026-12-30 20:00', '  Paper']);
});

test('tasks can be put in order and moved between lists', async () => {
  await clear();
  const [a, b, c] = [await add('A'), await add('B'), await add('C', { steps: [{ title: 'c1' }] })];
  const { lists: [{ id: mine }] } = await ok('GET', `${P}/meta`);
  await ok('POST', `${P}/tasks/${c.id}/place`, { list_id: mine, before: a.id });
  assert.deepEqual(short((await open()).filter((t) => !t.parent_id)), ['C', 'A', 'B']);
  for (let i = 0; i < 70; i++) { // until no number is left between two neighbours
    await ok('POST', `${P}/tasks/${i % 2 ? c.id : b.id}/place`, { list_id: mine, before: a.id });
    assert.deepEqual(short((await open()).filter((t) => !t.parent_id)), i % 2 ? ['B', 'C', 'A'] : ['C', 'B', 'A']);
  }
  const home = (await ok('POST', `${P}/lists`, { name: 'Home', color: '#00b894' })).id;
  const moved = await ok('POST', `${P}/tasks/${c.id}/place`, { list_id: home, before: null });
  assert.deepEqual((await open()).filter((t) => t.list_id === home).map((t) => t.title).sort(), ['C', 'c1']);
  await ok('POST', `${P}/undo`, moved);
  assert.equal((await open()).filter((t) => t.list_id === home).length, 0);
  await ok('DELETE', `${P}/lists/${home}`);
  assert.equal((await call('DELETE', `${P}/lists/${mine}`)).status, 409);
});

test('wrong tasks are refused', async () => {
  const bad = async (o: object) => (await call('POST', `${P}/tasks`, { title: 'x', ...o })).status;
  assert.equal(await bad({ title: '  ' }), 400);
  assert.equal(await bad({ due: '2026-02-30' }), 400);
  assert.equal(await bad({ due: today, due_time: '25:00' }), 400);
  assert.equal(await bad({ rule: 'FREQ=HOURLY', due: today }), 400);
  assert.equal(await bad({ list_id: 999 }), 404);
  assert.equal(await bad({ parent_id: 999 }), 404);
  assert.equal((await call('POST', `${P}/tasks/999/done`, { done: true })).status, 404);
});
