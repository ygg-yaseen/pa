import pg from 'pg';
import { config } from './config.ts';
import { token } from './crypto.ts';
import { apps, type Migration, type PaApp } from './apps/registry.ts';

pg.types.setTypeParser(1700, Number); // numeric
pg.types.setTypeParser(20, Number);   // bigint (counts)
pg.types.setTypeParser(1082, (v) => v); // date stays YYYY-MM-DD

const { escapeIdentifier: id, escapeLiteral: lit } = pg;

function urlFor(database: string, user?: string, password?: string) {
  const u = new URL(config.adminUrl);
  u.pathname = `/${encodeURIComponent(database)}`;
  if (user) { u.username = encodeURIComponent(user); u.password = encodeURIComponent(password!); }
  return u.toString();
}

/** Short-lived connection to the maintenance database, for create/drop. */
async function asAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: config.adminUrl });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

export async function transaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

/* ---------- control database: which databases exist, and sessions ---------- */

export let control: pg.Pool;

export async function initControl() {
  await asAdmin(async (c) => {
    const { rowCount } = await c.query('select 1 from pg_database where datname=$1', [config.controlDb]);
    if (!rowCount) await c.query(`create database ${id(config.controlDb)} template template0`);
    await c.query(`revoke connect, temporary on database ${id(config.controlDb)} from public`);
  });
  control = new pg.Pool({ connectionString: urlFor(config.controlDb), max: 5 });
  control.on('error', (e) => console.error('control pool:', e.message));
  await control.query(`
    create table if not exists setting (key text primary key, value text not null);
    create table if not exists tenant (
      name text primary key, db_name text not null unique, role_name text not null unique,
      login text not null, secret text not null, created_at timestamptz not null default now());
    create table if not exists session (
      id_hash text primary key, tenant text not null references tenant on delete cascade,
      secret text not null, created_at timestamptz not null default now(),
      expires_at timestamptz not null);`);
}

/* ---------- one database + one Postgres role per user ---------- */

export const names = (name: string) => ({ db: config.dbPrefix + name, role: `${config.dbPrefix}${name}_owner` });

export async function createDatabase(name: string): Promise<string> {
  const { db, role } = names(name);
  const password = token();
  await asAdmin(async (c) => {
    await c.query(`create role ${id(role)} login nosuperuser nocreatedb nocreaterole password ${lit(password)}`);
    try {
      await c.query(`grant ${id(role)} to current_user`);
      await c.query(`create database ${id(db)} owner ${id(role)} template template0`);
    } catch (e) {
      await c.query(`drop role ${id(role)}`);
      throw e;
    }
    await c.query(`revoke all on database ${id(db)} from public`);
  });
  return password;
}

export async function dropDatabase(name: string) {
  const { db, role } = names(name);
  await closePool(name);
  await asAdmin(async (c) => {
    await c.query(`drop database if exists ${id(db)} with (force)`);
    await c.query(`drop role if exists ${id(role)}`);
  });
}

export async function setRolePassword(name: string, password: string) {
  await asAdmin((c) => c.query(`alter role ${id(names(name).role)} password ${lit(password)}`));
}

const pools = new Map<string, Promise<pg.Pool>>();

/** Without a password (sign-in turned off), PA's own connection takes on the database's role. */
export function openPool(name: string, password: string | null): Promise<pg.Pool> {
  let p = pools.get(name);
  if (!p) {
    p = (async () => {
      const { db, role } = names(name);
      const who = password === null ? { connectionString: urlFor(db), options: `-c role=${role}` } : { connectionString: urlFor(db, role, password) };
      const pool = new pg.Pool({ ...who, max: 5, idleTimeoutMillis: 60_000 });
      pool.on('error', (e) => console.error('pool:', e.message));
      try { for (const app of await migrateAll(pool)) app.start?.(pool); } catch (e) { await pool.end(); throw e; }
      return pool;
    })();
    pools.set(name, p);
    p.catch(() => pools.delete(name));
  }
  return p;
}
export async function closePool(name: string) {
  const p = pools.get(name);
  pools.delete(name);
  if (p) await p.then(async (x) => { await Promise.all(apps.map((a) => a.stop?.(x))); await x.end(); }).catch(() => {});
}
export async function closeAll() {
  await Promise.all([...pools.keys()].map(closePool));
  await control?.end();
}

/* ---------- migrations ---------- */

const core: Migration[] = [
  `create table pa_app (id text primary key, enabled boolean not null, installed_at timestamptz not null default now())`,
];

export async function migrate(pool: pg.Pool, app: string, steps: Migration[]) {
  await transaction(pool, async (c) => {
    await c.query('select pg_advisory_xact_lock(7201)');
    await c.query('create table if not exists pa_migration (app text, version int, at timestamptz default now(), primary key (app, version))');
    const { rows } = await c.query('select coalesce(max(version),0) v from pa_migration where app=$1', [app]);
    for (let v = rows[0].v; v < steps.length; v++) {
      await c.query(steps[v]);
      await c.query('insert into pa_migration(app,version) values ($1,$2)', [app, v + 1]);
    }
  });
}

/** Brings every app that is turned on up to date, and says which those are. */
async function migrateAll(pool: pg.Pool): Promise<PaApp[]> {
  await migrate(pool, 'core', core);
  const { rows } = await pool.query('select id from pa_app where enabled');
  const on = apps.filter((a) => rows.some((r) => r.id === a.id));
  for (const app of on) if (app.migrations) await migrate(pool, app.id, app.migrations);
  return on;
}
