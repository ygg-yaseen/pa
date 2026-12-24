import type { Pool } from 'pg';

/** meta: calendars, lists or settings changed. events: events or tasks. google: how far the sync is. by: who changed it, unless it was somebody here. */
export type Message = { meta?: true; events?: true; habits?: true; notes?: true; google?: true; by?: 'google' };
/** Tells every open window of one database that something changed, so it can load it again. */
type Listener = (message: Message) => void;
const listeners = new WeakMap<Pool, Set<Listener>>();

export function listen(db: Pool, fn: Listener) {
  const all = listeners.get(db) ?? new Set();
  listeners.set(db, all.add(fn));
  return () => { all.delete(fn); };
}
export const tell = (db: Pool, message: Message) => listeners.get(db)?.forEach((fn) => fn(message));
