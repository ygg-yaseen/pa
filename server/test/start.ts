// Starts PA on a throw-away control database, with one user signed in. Everything is dropped at the end.
import assert from 'node:assert/strict';
import { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';
import pg from 'pg';

const stamp = `${process.pid}_${Date.now().toString(36)}`;
process.env.PA_CONTROL_DB = `patest_${stamp}_control`;
process.env.PA_DB_PREFIX = `patest_${stamp}_`;
export const { config } = await import('../config.ts');
export const db = await import('../db.ts');
const { createApp } = await import('../app.ts');

export const origin = { url: '' };
let server: ReturnType<ReturnType<typeof createApp>['listen']>, cookie = '';

export async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${origin.url}/api${path}`, { method, headers: { 'x-pa': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let data: any = t;
  try { data = JSON.parse(t); } catch { /* text */ }
  return { status: r.status, data, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' };
}
/** The answer of a request that has to work. */
export async function ok(method: string, path: string, body?: unknown) {
  const r = await call(method, path, body);
  assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
export const userDb = async () => db.openPool('alice', null);

export function start(app: string) {
  before(async () => {
    await db.initControl();
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    origin.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await ok('POST', '/setup', { master: 'master-pass-1' });
    cookie = (await call('POST', '/databases', { master: 'master-pass-1', name: 'alice', login: 'alice', password: 'alice-pass-12' })).cookie;
    await ok('POST', `/apps/${app}/enable`);
  });
  after(async () => {
    server.closeAllConnections(); server.close();
    await db.dropDatabase('alice');
    await db.closeAll();
    const c = new pg.Client({ connectionString: config.adminUrl });
    await c.connect();
    await c.query(`drop database if exists ${pg.escapeIdentifier(config.controlDb)} with (force)`);
    await c.end();
  });
}
