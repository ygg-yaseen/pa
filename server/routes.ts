import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { control, createDatabase, dropDatabase, migrate, names, openPool } from './db.ts';
import { hashPassword, openWithPassword, sealWithPassword, verifyPassword } from './crypto.ts';
import { clientKey, guarded, HttpError } from './http.ts';
import { clearCookie, endSession, requireSession, setSignIn, signInIsOff, startSession } from './sessions.ts';
import { apps } from './apps/registry.ts';

const dbName = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,29}$/, 'Database name: 2-30 characters, small letters, numbers or _, starting with a letter');
const newPassword = z.string().min(10, 'Password must be at least 10 characters').max(200);
const password = z.string().min(1, 'Enter your password').max(200);

export const api = Router();

/* ---------- master password + database manager ---------- */

const masterHash = async () => (await control.query(`select value from setting where key='master'`)).rows[0]?.value as string | undefined;

async function checkMaster(key: string, given: string) {
  const hash = await masterHash();
  if (!hash) throw new HttpError(409, 'Set a master password first');
  await guarded(`master|${key}`, async () => ((await verifyPassword(given, hash)) ? true : null), 'Wrong master password');
}

/** Checks a database's own credentials and returns its Postgres password. */
async function unlock(key: string, name: string, login: string | null, pass: string) {
  return guarded(`db|${name}|${key}`, async () => {
    const { rows } = await control.query('select login, secret from tenant where name=$1', [name]);
    if (!rows[0]) { await hashPassword(pass); return null; } // same work, so timing does not reveal names
    const secret = await openWithPassword(pass, rows[0].secret);
    return login === null || login.toLowerCase() === rows[0].login.toLowerCase() ? secret : null;
  }, 'Those details do not match');
}

api.get('/status', async (_req, res) => {
  const { rows } = await control.query('select exists(select 1 from tenant) has');
  res.json({ ready: Boolean(await masterHash()), hasDatabases: rows[0].has });
});

api.post('/setup', async (req, res) => {
  const b = z.object({ master: newPassword }).parse(req.body);
  const r = await control.query(`insert into setting values ('master',$1) on conflict do nothing`, [await hashPassword(b.master)]);
  if (!r.rowCount) throw new HttpError(409, 'A master password is already set');
  res.json({ ok: true });
});

api.post('/databases/list', async (req, res) => {
  const b = z.object({ master: password }).parse(req.body);
  await checkMaster(clientKey(req), b.master);
  const { rows } = await control.query(
    `select t.name, t.login, t.created_at, pg_database_size(d.oid) size
     from tenant t left join pg_database d on d.datname=t.db_name order by t.name`);
  res.json(rows);
});

api.post('/databases', async (req, res) => {
  const b = z.object({ master: password, name: dbName, login: z.string().trim().min(2, 'Login is too short').max(100), password: newPassword }).parse(req.body);
  await checkMaster(clientKey(req), b.master);
  const { db, role } = names(b.name);
  const taken = await control.query('select 1 from pg_database where datname=$1 union all select 1 from pg_roles where rolname=$2', [db, role]);
  if (taken.rowCount) throw new HttpError(409, 'A database with this name already exists');
  const secret = await createDatabase(b.name);
  try {
    await control.query('insert into tenant(name,db_name,role_name,login,secret) values ($1,$2,$3,$4,$5)',
      [b.name, db, role, b.login, await sealWithPassword(b.password, secret)]);
    await openPool(b.name, secret);
  } catch (e) {
    await control.query('delete from tenant where name=$1', [b.name]);
    await dropDatabase(b.name);
    throw e;
  }
  await startSession(res, b.name, secret);
  res.status(201).json({ ok: true });
});

/** Deleting needs both the master password and the database's own password. */
api.post('/databases/delete', async (req, res) => {
  const b = z.object({ master: password, name: dbName, password }).parse(req.body);
  await checkMaster(clientKey(req), b.master);
  await unlock(clientKey(req), b.name, null, b.password);
  await dropDatabase(b.name);
  await control.query('delete from tenant where name=$1', [b.name]);
  await setSignIn(b.name, true);
  res.json({ ok: true });
});

/* ---------- sign in ---------- */

api.post('/login', async (req, res) => {
  const b = z.object({ database: z.string().trim().toLowerCase().max(60), login: z.string().trim().max(100), password }).parse(req.body);
  const secret = await unlock(clientKey(req), b.database, b.login, b.password);
  await openPool(b.database, secret);
  await startSession(res, b.database, secret);
  res.json({ ok: true });
});

api.use(requireSession); // everything below needs a signed-in user

api.post('/logout', async (req, res) => { await endSession(res, req.session); res.json({ ok: true }); });

api.post('/logout-all', async (req, res) => {
  await control.query('delete from session where tenant=$1', [req.session.name]);
  clearCookie(res);
  res.json({ ok: true });
});

api.post('/password', async (req, res) => {
  const b = z.object({ current: password, next: newPassword }).parse(req.body);
  const secret = await unlock(clientKey(req), req.session.name, null, b.current);
  await control.query('update tenant set secret=$2 where name=$1', [req.session.name, await sealWithPassword(b.next, secret)]);
  await control.query('delete from session where tenant=$1 and id_hash<>$2', [req.session.name, req.session.idHash]);
  res.json({ ok: true });
});

/** Both ways need the password: to prove who is asking, and so nobody turns sign-in back on without knowing it. */
api.post('/sign-in', async (req, res) => {
  const b = z.object({ required: z.boolean(), password }).parse(req.body);
  const secret = await unlock(clientKey(req), req.session.name, null, b.password);
  await setSignIn(req.session.name, b.required);
  if (b.required) await startSession(res, req.session.name, secret); // whoever turned it on stays signed in
  res.json({ ok: true });
});

/* ---------- app store ---------- */

api.get('/me', async (req, res) => {
  const { rows } = await req.db.query('select id, enabled from pa_app');
  const state = new Map(rows.map((r) => [r.id, r.enabled]));
  res.json({
    database: req.session.name,
    login: req.session.login,
    signIn: !(await signInIsOff(req.session.name)),
    apps: apps.map(({ id, name, tagline, features, router }) => ({
      id, name, tagline, features, available: Boolean(router), enabled: state.get(id) === true, hasData: state.has(id),
    })),
  });
});

const daysChanged = (db: Pool) => apps.forEach((a) => a.daysChanged?.(db));

api.post('/apps/:id/enable', async (req, res) => {
  const app = apps.find((a) => a.id === req.params.id && a.router);
  if (!app) throw new HttpError(404, 'This app is not available yet');
  await migrate(req.db, app.id, app.migrations ?? []);
  await req.db.query('insert into pa_app(id,enabled) values ($1,true) on conflict (id) do update set enabled=true', [app.id]);
  app.start?.(req.db);
  if (app.days) daysChanged(req.db);
  res.json({ ok: true });
});

/** Turning an app off hides it and blocks its API; its data stays. */
api.post('/apps/:id/disable', async (req, res) => {
  await req.db.query('update pa_app set enabled=false where id=$1', [req.params.id]);
  const app = apps.find((a) => a.id === req.params.id);
  await app?.stop?.(req.db);
  if (app?.days) daysChanged(req.db);
  res.json({ ok: true });
});

for (const app of apps) {
  if (!app.router) continue;
  api.use(`/apps/${app.id}`, async (req, res, next) => {
    const { rowCount } = await req.db.query('select 1 from pa_app where id=$1 and enabled', [app.id]);
    if (!rowCount) throw new HttpError(403, `Enable ${app.name} in the App Store first`);
    if (app.days && req.method !== 'GET') res.on('finish', () => daysChanged(req.db));
    next();
  }, app.router);
}
