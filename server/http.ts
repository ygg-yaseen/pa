import type { Request, RequestHandler } from 'express';
import type { Pool } from 'pg';
import type { Session } from './sessions.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** For JSON.parse: PostgreSQL stores neither the character 0 nor half of an emoji, which pasted text may hold. */
export const storable = (_key: string, v: unknown) => (typeof v === 'string' && /[\0\ud800-\udfff]/.test(v) ? v.replaceAll('\0', '').toWellFormed() : v);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { session: Session; db: Pool } }
}

const WINDOW = 5 * 60_000;
const MAX_FAILS = 5;
const attempts = new Map<string, { fails: number; until: number }>();

/** Run a credential check, locking the key for five minutes after five failures. */
export async function guarded<T>(key: string, check: () => Promise<T | null>, failure: string): Promise<T> {
  const now = Date.now();
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  let a = attempts.get(key);
  if (!a || a.until < now) { a = { fails: 0, until: now + WINDOW }; attempts.set(key, a); }
  if (a.fails >= MAX_FAILS) throw new HttpError(429, 'Too many attempts. Please wait five minutes and try again.');
  a.fails++; // counted before the slow check so parallel guesses cannot slip through
  a.until = now + WINDOW;
  const ok = await check();
  if (ok === null) throw new HttpError(401, failure);
  attempts.delete(key);
  return ok;
}

export const clientKey = (req: Request) => req.socket.remoteAddress ?? 'unknown';

export const requireHeader: RequestHandler = (req, _res, next) => {
  // A custom header cannot be sent cross-site without CORS approval, which we never give.
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('x-pa') !== '1') throw new HttpError(403, 'Request blocked');
  next();
};
