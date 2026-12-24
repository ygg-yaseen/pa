// Runs against the local PostgreSQL using throw-away databases that are dropped at the end.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import pg from 'pg';

const stamp = Date.now().toString(36);
process.env.PA_CONTROL_DB = `patest_${stamp}_control`;
process.env.PA_DB_PREFIX = `patest_${stamp}_`;
const { config } = await import('../config.ts');
const db = await import('../db.ts');
const { createApp } = await import('../app.ts');

const master = 'master-pass-1', pass = 'alice-pass-12';
let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

async function call(method: string, path: string, body?: unknown, cookie = '', headers: Record<string, string> = { 'x-pa': '1' }) {
  const r = await fetch(base + path, { method, headers: { ...headers, cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let data: any = t;
  try { data = JSON.parse(t); } catch { /* text */ }
  return { status: r.status, data, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' };
}

before(async () => {
  await db.initControl();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(async () => {
  server.closeAllConnections(); server.close();
  for (const n of ['alice', 'bob']) await db.dropDatabase(n);
  await db.closeAll();
  const c = new pg.Client({ connectionString: config.adminUrl });
  await c.connect();
  await c.query(`drop database if exists ${pg.escapeIdentifier(config.controlDb)} with (force)`);
  await c.end();
});

let alice = '', bob = '';

test('setup, databases, isolation', async () => {
  assert.equal((await call('POST', '/databases', { master, name: 'alice', login: 'alice', password: pass })).status, 409);
  assert.equal((await call('POST', '/setup', { master })).status, 200);
  assert.equal((await call('POST', '/setup', { master: 'another-master' })).status, 409);
  assert.equal((await call('POST', '/databases', { master: 'wrong', name: 'alice', login: 'alice', password: pass })).status, 401);
  const a = await call('POST', '/databases', { master, name: 'alice', login: 'alice', password: pass });
  assert.equal(a.status, 201);
  alice = a.cookie;
  assert.equal((await call('POST', '/databases', { master, name: 'alice', login: 'eve', password: pass })).status, 409);
  bob = (await call('POST', '/databases', { master, name: 'bob', login: 'bob', password: 'bob-password-1' })).cookie;
  // each database refuses the other owner's role
  const c = new pg.Client({ connectionString: config.adminUrl });
  await c.connect();
  const { rows } = await c.query(`select has_database_privilege($1,$2,'connect') own, has_database_privilege($1,$3,'connect') other`,
    [db.names('alice').role, db.names('alice').db, db.names('bob').db]);
  await c.end();
  assert.deepEqual(rows[0], { own: true, other: false });
  // bob's login does not open alice's database
  assert.equal((await call('POST', '/login', { database: 'alice', login: 'bob', password: 'bob-password-1' })).status, 401);
});

test('requests without a session or the app header are refused', async () => {
  assert.equal((await call('GET', '/me')).status, 401);
  assert.equal((await call('GET', '/me', undefined, `pa_session=${'a'.repeat(64)}`)).status, 401);
  assert.equal((await call('POST', '/logout', {}, alice, {})).status, 403);
});

test('apps stay locked until enabled', async () => {
  const me = await call('GET', '/me', undefined, alice);
  assert.ok(me.data.apps.every((a: any) => !a.enabled));
  assert.equal((await call('GET', '/apps/credit-card/cards', undefined, alice)).status, 403);
  assert.equal((await call('POST', '/apps/todo/enable', {}, alice)).status, 404);
  assert.equal((await call('POST', '/apps/credit-card/enable', {}, alice)).status, 200);
  assert.equal((await call('GET', '/apps/credit-card/cards', undefined, alice)).status, 200);
  assert.equal((await call('GET', '/apps/credit-card/cards', undefined, bob)).status, 403);
});

const cc = '/apps/credit-card';
const tx = (o: object) => ({ date: '2026-03-05', merchant: 'CITY FUELS', category: 'Fuel', amount: 500, kind: 'debit', ...o });

test('cards, statements, payment and totals', async () => {
  const card = (await call('POST', `${cc}/cards`, { name: 'Alpha', last4: '1234', billing_day: 31, due_day: 18 }, alice)).data.id;
  assert.equal((await call('POST', `${cc}/cards`, { name: 'alpha' }, alice)).status, 409);
  assert.equal((await call('POST', `${cc}/cards`, { name: 'X', last4: '4111111111111111' }, alice)).status, 400);
  const st = (await call('POST', `${cc}/statements`, { card_id: card, period: '2026-02' }, alice)).data.id;
  assert.equal((await call('POST', `${cc}/statements`, { card_id: card, period: '2026-02' }, alice)).status, 409);
  await call('POST', `${cc}/statements/${st}/transactions`, [tx({}), tx({ kind: 'credit', amount: 20 }), tx({ merchant: 'BIG TV', amount: 9000, counted: false }), tx({ merchant: 'PAYMENT RECEIVED', kind: 'payment', amount: 77, category: 'Payment' }), tx({ merchant: 'UPI-City Fuels', amount: 0.1 })], alice);
  let s = (await call('GET', `${cc}/statements/${st}`, undefined, alice)).data;
  assert.deepEqual([s.amount, s.status, s.statement_date, s.due_date, s.period], [480.1, 'overdue', '2026-02-28', '2026-03-18', '2026-02']);
  await call('PATCH', `${cc}/statements/${st}`, { paid_on: '2026-03-10' }, alice);
  s = (await call('GET', `${cc}/statements/${st}`, undefined, alice)).data;
  assert.deepEqual([s.status, s.paid_on, s.paid_amount], ['paid', '2026-03-10', 480.1]);
  // editing one field leaves the others alone
  await call('PATCH', `${cc}/transactions/${s.transactions[2].id}`, { note: 'moved to EMI' }, alice);
  s = (await call('GET', `${cc}/statements/${st}`, undefined, alice)).data;
  assert.equal(s.transactions[2].counted, false);
  assert.equal(s.paid_on, '2026-03-10');
  await call('PATCH', `${cc}/statements/${st}`, { paid_on: null }, alice);
  assert.equal((await call('GET', `${cc}/statements/${st}`, undefined, alice)).data.paid_amount, null);
});

test('search, groups, dashboard and export', async () => {
  const get = async (p: string) => (await call('GET', cc + p, undefined, alice)).data;
  assert.equal((await get('/transactions?q=city fuels')).count, 3);
  assert.equal((await get('/transactions?q=%25')).count, 0);
  assert.equal((await get(`/transactions?q=${encodeURIComponent("' or 1=1 --")}`)).count, 0);
  assert.equal((await get('/transactions?kind=debit&min=400')).count, 2);
  const g = await get('/transactions/groups?by=merchant');
  assert.equal(g.find((x: any) => x.key === 'CITY FUELS').count, 3);
  const d = await get('/dashboard?from=2026-01&to=2026-12');
  assert.equal(d.totals.spent, 480.1);
  assert.equal(d.byCategory.length, 1);
  assert.equal(d.open.length, 1);
  assert.match(await get('/transactions/export'), /BIG TV/);
});

test('sign-in can be turned off for one database, on this computer only', async () => {
  // fetch does not allow a different Host header
  const me = (headers: Record<string, string> = {}) => new Promise<number>((ok, bad) => {
    request(`${base}/me`, { headers }, (r) => { r.resume(); ok(r.statusCode!); }).on('error', bad).end();
  });
  assert.equal((await call('GET', '/me', undefined, alice)).data.signIn, true);
  assert.equal((await call('POST', '/sign-in', { required: false, password: pass })).status, 401); // not signed in
  assert.equal((await call('POST', '/sign-in', { required: false, password: 'wrong' }, alice)).status, 401);
  assert.equal(await me(), 401);

  assert.equal((await call('POST', '/sign-in', { required: false, password: pass }, alice)).status, 200);
  await db.closePool('alice'); // as after a restart: nobody has given a password yet
  const open = await call('GET', '/me');
  assert.deepEqual([open.status, open.data.database, open.data.login, open.data.signIn], [200, 'alice', 'alice', false]);
  assert.equal((await call('GET', `${cc}/cards`)).data.length, 1);
  assert.equal((await call('GET', '/me', undefined, bob)).data.database, 'bob'); // signing in still opens your own
  assert.equal((await call('GET', '/me', undefined, `pa_session=${'a'.repeat(64)}`)).data.database, 'alice');
  assert.equal(await me({ 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(await me({ 'sec-fetch-site': 'cross-site' }), 401);
  assert.equal(await me({ 'x-forwarded-for': '203.0.113.9' }), 401);
  config.allowedHosts.push('pa.test');
  assert.equal(await me({ host: 'pa.test' }), 401);
  config.allowedHosts.pop();
  assert.equal(await me({ host: 'pa.test' }), 403);

  // PA's own connection is used, but only with the rights of the database's role
  const { rows } = await (await db.openPool('alice', null)).query('select current_user as who, session_user as via');
  assert.equal(rows[0].who, db.names('alice').role);
  assert.notEqual(rows[0].via, rows[0].who);

  assert.equal((await call('POST', '/sign-in', { required: true, password: 'wrong' })).status, 401);
  const on = await call('POST', '/sign-in', { required: true, password: pass });
  assert.equal(on.status, 200);
  assert.equal(await me(), 401);
  assert.equal((await call('GET', '/me', undefined, on.cookie)).data.signIn, true); // whoever turned it on stays in
});

test('password change, sign out, lockout, delete', async () => {
  assert.equal((await call('POST', '/password', { current: 'nope', next: 'new-password-1' }, alice)).status, 401);
  const second = (await call('POST', '/login', { database: 'alice', login: 'Alice', password: pass })).cookie;
  assert.equal((await call('POST', '/password', { current: pass, next: 'new-password-1' }, alice)).status, 200);
  assert.equal((await call('GET', '/me', undefined, second)).status, 401);
  assert.equal((await call('POST', '/login', { database: 'alice', login: 'alice', password: pass })).status, 401);
  await call('POST', '/logout', {}, alice);
  assert.equal((await call('GET', '/me', undefined, alice)).status, 401);
  assert.equal((await call('POST', '/databases/delete', { master, name: 'bob', password: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/databases/delete', { master, name: 'bob', password: 'bob-password-1' })).status, 200);
  assert.equal((await call('GET', '/me', undefined, bob)).status, 401);
  for (let i = 0; i < 5; i++) await call('POST', '/login', { database: 'alice', login: 'alice', password: 'bad' });
  assert.equal((await call('POST', '/login', { database: 'alice', login: 'alice', password: 'new-password-1' })).status, 429);
});
