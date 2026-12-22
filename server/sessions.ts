import type { RequestHandler, Response } from 'express';
import { config } from './config.ts';
import { openWithToken, sealWithToken, sha256, token } from './crypto.ts';
import { control, openPool } from './db.ts';
import { HttpError } from './http.ts';

export type Session = { idHash: string; name: string; login: string; secret: string };
const COOKIE = 'pa_session';
const cookieOpts = { httpOnly: true, sameSite: 'strict' as const, secure: config.secureCookie, path: '/' };

/**
 * The database password is stored encrypted with a key derived from the cookie,
 * and only a hash of the cookie is stored, so the control database alone opens nothing.
 */
export async function startSession(res: Response, name: string, secret: string) {
  const t = token();
  await control.query('delete from session where expires_at < now()');
  await control.query(
    `insert into session(id_hash,tenant,secret,expires_at) values ($1,$2,$3, now() + $4 * interval '1 hour')`,
    [sha256(t), name, sealWithToken(t, secret), config.sessionHours]);
  res.cookie(COOKIE, t, cookieOpts);
}

export async function endSession(res: Response, s: Session) {
  await control.query('delete from session where id_hash=$1', [s.idHash]);
  res.clearCookie(COOKIE, cookieOpts);
}
export const clearCookie = (res: Response) => res.clearCookie(COOKIE, cookieOpts);

export const requireSession: RequestHandler = async (req, _res, next) => {
  const t = /(?:^|;\s*)pa_session=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];
  if (!t) throw new HttpError(401, 'Please sign in');
  const idHash = sha256(t);
  // Sliding expiry: each use extends the session.
  const { rows } = await control.query(
    `update session s set expires_at = now() + $2 * interval '1 hour' from tenant n
     where s.id_hash=$1 and s.expires_at > now() and n.name=s.tenant returning n.name, n.login, s.secret`,
    [idHash, config.sessionHours]);
  const secret = rows[0] && openWithToken(t, rows[0].secret);
  if (!secret) throw new HttpError(401, 'Your session has ended. Please sign in again.');
  req.session = { idHash, name: rows[0].name, login: rows[0].login, secret };
  req.db = await openPool(rows[0].name, secret);
  next();
};
