// Starts PA on throw-away databases, with one user signed in and one app turned on.
import { close, db, open } from './databases.ts';
import assert from 'node:assert/strict';
import { after, before } from 'node:test';

export const origin = { url: '' };
export let cookie = '';

export async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(origin.url + path, { method, headers: { 'x-pa': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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

/** `then`: what else has to happen before the first test. */
export function start(app: string, then?: () => Promise<unknown>) {
  before(async () => {
    origin.url = await open();
    await ok('POST', '/setup', { master: 'master-pass-1' });
    cookie = (await call('POST', '/databases', { master: 'master-pass-1', name: 'alice', login: 'alice', password: 'alice-pass-12' })).cookie;
    await ok('POST', `/apps/${app}/enable`);
    await then?.();
  });
  after(close);
}
