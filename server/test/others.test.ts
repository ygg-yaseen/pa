import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, cookie, ok, origin, start, userDb } from './start.ts';

const { reminders } = await import('../apps/planner/reminders.ts');

start('planner', () => ok('POST', '/apps/credit-card/enable'));
const P = '/apps/planner', C = '/apps/credit-card';
const bills: Record<string, number> = {};
const days = async (query: string) => (await ok('GET', `${P}/days?${query}`)).map((d: any) => [d.day, d.title, d.value, d.done?.day ?? null]);

test('card payments stand on the day they are due', async () => {
  const card = async (name: string, day: object) => (await ok('POST', `${C}/cards`, { name, color: 2, ...day })).id;
  const alpha = await card('Alpha', { billing_day: 21, due_day: 8 }), beta = await card('Beta', {});
  const bill = async (key: string, card_id: number, period: string, body: object) => {
    bills[key] = (await ok('POST', `${C}/statements`, { card_id, period })).id;
    await ok('PATCH', `${C}/statements/${bills[key]}`, body);
  };
  await bill('oct', alpha, '2098-10', { amount_override: 1200, paid_on: '2098-11-05' });
  await bill('nov', alpha, '2098-11', { amount_override: 0 });
  await bill('dec', alpha, '2098-12', { amount_override: 123456.5 });
  await bill('undated', beta, '2098-12', { amount_override: 50 });
  await bill('dated', beta, '2098-11', { amount_override: 75, due_date: '2098-12-20' });

  assert.deepEqual(await days('from=2098-11-01&to=2099-01-31'), [['2098-11-08', 'Alpha bill', '₹1,200.00', '2098-11-05'], ['2098-12-20', 'Beta bill', '₹75.00', null], ['2099-01-08', 'Alpha bill', '₹1,23,456.50', null]]);
  assert.deepEqual(await days('from=2098-12-01&to=2098-12-31'), [['2098-12-20', 'Beta bill', '₹75.00', null]]);
  // without a first day: whatever is still open
  assert.deepEqual((await days('to=2099-01-07')).map((d: any) => d[1]), ['Beta bill']);
  assert.deepEqual((await days('to=2099-01-08')).map((d: any) => d[1]), ['Beta bill', 'Alpha bill']);
  const [first] = await ok('GET', `${P}/days?to=2099-01-07`);
  assert.deepEqual([first.app, first.text, first.path, first.color], ['credit-card', 'Statement of November 2098', `/credit-card/statements/${bills.dated}`, 'var(--card-2)']);
  assert.equal((await call('GET', `${P}/days`)).status, 400);
});

test('a payment that is still open is named ahead and on the day', async () => {
  const list = async () => (await reminders(await userDb(), 'Asia/Kolkata', Date.parse('2098-12-15T08:00:00+05:30'))).map((r) => [r.at, r.title, r.text.replaceAll('\u00a0', ' '), r.path]);
  const beta = `/credit-card/statements/${bills.dated}`, alpha = `/credit-card/statements/${bills.dec}`;
  const day = (d: string, h = '03:30') => `${d}T${h}:00.000Z`;
  assert.deepEqual(await list(), [
    [day('2098-12-19'), 'Beta bill', '₹75.00 · due tomorrow', beta], [day('2098-12-20'), 'Beta bill', '₹75.00 · due today', beta],
    [day('2099-01-07'), 'Alpha bill', '₹1,23,456.50 · due tomorrow', alpha], [day('2099-01-08'), 'Alpha bill', '₹1,23,456.50 · due today', alpha],
  ]);
  await ok('PATCH', `${P}/settings`, { app_reminder: 3, task_reminder: '07:15' });
  assert.deepEqual((await list()).slice(0, 2), [[day('2098-12-17', '01:45'), 'Beta bill', '₹75.00 · due Sat, 20 Dec', beta], [day('2098-12-20', '01:45'), 'Beta bill', '₹75.00 · due today', beta]]);
  await ok('PATCH', `${P}/settings`, { app_reminder: 0, task_reminder: null });
  assert.deepEqual((await list()).map((r) => r[0]), [day('2098-12-20'), day('2099-01-08')]);
  await ok('PATCH', `${P}/settings`, { app_reminder: null });
  assert.deepEqual(await list(), []);
  await ok('PATCH', `${P}/settings`, { app_reminder: 1, task_reminder: '09:00' });
});

test('the planner hears of changes in the other app, and only shows apps that are turned on', async () => {
  const stream = await fetch(`${origin.url}${P}/stream`, { headers: { cookie } });
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  const next = async () => { for (;;) { const { value } = await reader.read(); if (value?.startsWith('data:')) return JSON.parse(value.slice(5)); } };
  const heard = async (act: Promise<unknown>) => { const [m] = await Promise.all([next(), act]); return m; };

  assert.deepEqual(await heard(ok('PATCH', `${C}/statements/${bills.dated}`, { paid_on: '2098-12-01' })), { meta: true, events: true });
  assert.deepEqual(await days('from=2098-12-01&to=2098-12-31'), [['2098-12-20', 'Beta bill', '₹75.00', '2098-12-01']]);
  assert.deepEqual((await ok('GET', `${P}/meta`)).others, [{ id: 'credit-card', name: 'Credit Card', days: 'Card payments' }]);

  assert.deepEqual(await heard(ok('POST', '/apps/credit-card/disable')), { meta: true, events: true });
  assert.deepEqual((await ok('GET', `${P}/meta`)).others, []);
  assert.deepEqual(await days('from=2098-01-01&to=2099-12-31'), []);
  await heard(ok('POST', '/apps/credit-card/enable'));
  assert.equal((await days('from=2098-01-01&to=2099-12-31')).length, 3);
  await reader.cancel();
});
