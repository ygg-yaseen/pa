import type { Pool } from 'pg';

/** Tells every open window of one database that something changed, so it can load it again. */
type Listener = (message: object) => void;
const listeners = new WeakMap<Pool, Set<Listener>>();

export function listen(db: Pool, fn: Listener) {
  const all = listeners.get(db) ?? new Set();
  listeners.set(db, all.add(fn));
  return () => { all.delete(fn); };
}
export const tell = (db: Pool, message: object) => listeners.get(db)?.forEach((fn) => fn(message));
