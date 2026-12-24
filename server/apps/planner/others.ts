import type { Pool } from 'pg';
import { type AppDay, apps } from '../registry.ts';

/** The other apps that have something to show on a calendar and are turned on. */
export async function others(db: Pool) {
  const { rows } = await db.query('select id from pa_app where enabled');
  return apps.filter((a) => a.days && rows.some((r) => r.id === a.id));
}
/** What they have from one day to another, or, without a first day, whatever is still open until then. */
export async function daysOf(db: Pool, from: string | null, to: string): Promise<(AppDay & { app: string })[]> {
  const all = await Promise.all((await others(db)).map(async (a) => (await a.days!.read(db, from, to)).map((d) => ({ ...d, app: a.id }))));
  return all.flat();
}
