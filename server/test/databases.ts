// Throw-away databases for one test run. Import this before anything else from the server.
import { rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';

const own = `patest_${process.pid}_${Date.now().toString(36)}_`;
process.env.PA_CONTROL_DB = `${own}control`;
process.env.PA_DB_PREFIX = own;
export const { config } = await import('../config.ts');
// Had something read the settings before, the tests would run on PA's real databases.
if (config.controlDb !== `${own}control` || config.dbPrefix !== own) throw new Error('Import test/databases.ts before anything else from the server');
export const db = await import('../db.ts');
const { createApp } = await import('../app.ts');

let server: Server;
/** Starts PA and returns its address. */
export async function open(): Promise<string> {
  await db.initControl();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}
/** Stops PA and drops what this run made: only names that begin with its own stamp. */
export async function close() {
  server?.closeAllConnections(); server?.close();
  await db.closeAll();
  const c = new pg.Client({ connectionString: config.adminUrl });
  await c.connect();
  const named = async (q: string): Promise<string[]> => (await c.query(q, [own])).rows.map((r) => pg.escapeIdentifier(r.name));
  for (const n of await named('select datname "name" from pg_database where starts_with(datname, $1)')) await c.query(`drop database ${n} with (force)`);
  for (const n of await named('select rolname "name" from pg_roles where starts_with(rolname, $1)')) await c.query(`drop role ${n}`);
  await c.end();
  await rm(config.keyFile, { force: true });
}
