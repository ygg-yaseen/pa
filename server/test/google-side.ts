// What the tests of the Google sync share: PA with a planner, and somebody using the stand-in for Google.
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { calendar, consent, keyFile, lineOf, shown, stopGoogle } from './google.ts';

// The stand-in has to run before PA reads its settings.
const { call, ok, origin, start, userDb } = await import('./start.ts');
const { startOf } = await import('../apps/planner/series.ts');
export { call, ok, origin, userDb };

export const P = '/apps/planner', ME = 'someone@example.com', zone = 'Asia/Kolkata', DAY = 86_400_000;
export const q = async (sql: string, args: unknown[] = []) => (await (await userDb()).query(sql, args)).rows;
export function setUp(then?: () => Promise<unknown>) {
  calendar(ME, { summary: 'Me' });
  start('planner', then);
  after(stopGoogle);
}
export const signIn = async (email?: string) => fetch(consent((await ok('POST', `${P}/google/sign-in`)).url, email));
export const connect = async () => { await ok('PUT', `${P}/google/client`, keyFile); await signIn(); await sync(); };

/** Deleting waits for the time in which it can be undone. Here that time is over at once. */
export const later = () => q(`update pl_event set deleted_at=deleted_at - interval '1 minute', changed_at=changed_at - interval '1 minute' where version is distinct from sent`);
export const sync = () => ok('POST', `${P}/google/sync`);
export const settle = async () => { await later(); await sync(); await later(); return sync(); };
export const idOf = async (id: string) => (await q('select id from pl_calendar where google_id=$1', [id]))[0].id as number;
export const events = (from = '2026-12-01', to = '2027-01-31') => ok('GET', `${P}/events?${new URLSearchParams({ from, to, zone })}`);
export const timed = (from: string, to: string, more = {}) => ({ when: { all_day: false, start: from, end: to, time_zone: zone }, ...more });
export const days = (from: string, to: string, more = {}) => ({ when: { all_day: true, start: from, end: to, time_zone: zone }, ...more });

export const span = [Date.parse('2026-11-01T00:00:00Z'), Date.parse('2027-04-01T00:00:00Z')] as const;
/** What a calendar shows in PA, written like `shown` does it for Google. */
export async function here(cal = ME): Promise<string[]> {
  const id = await idOf(cal);
  return (await events('2026-10-20', '2027-04-10')).filter((e: any) => e.calendar_id === id).map((e: any) => {
    const from = startOf(e.start), to = startOf(e.end) + (e.all_day ? DAY : 0);
    return from < span[1] && (to > span[0] || from >= span[0]) ? lineOf({ ...e, start: from, end: to, allDay: e.all_day }) : null;
  }).filter(Boolean).sort();
}
export const there = (cal = ME) => shown(cal, ...span);
/** Tells only the differences: comparing the long lists as a whole takes minutes when they differ. */
export function equal(a: string[], b: string[], note = '') {
  const left = [...b], extra = a.filter((x) => { const i = left.indexOf(x); if (i >= 0) left.splice(i, 1); return i < 0; });
  assert.deepEqual({ onlyInFirst: extra.slice(0, 6), onlyInSecond: left.slice(0, 6) }, { onlyInFirst: [], onlyInSecond: [] }, note);
}
/** Both sides have to show the same. */
export const agree = async (cal = ME, note = '') => equal(await here(cal), there(cal), `PA and Google ${note}`);
