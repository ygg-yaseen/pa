import { DAY } from '../../../shared/days.ts';

/** "Wall" times are what a clock on the wall shows, written as if it were UTC. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string) {
  let c = clocks.get(zone);
  if (!c) {
    c = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    clocks.set(zone, c);
  }
  return c;
}
export function isZone(zone: string) {
  try { clock(zone); return true; } catch { return false; }
}

export function wall(at: number, zone: string): number {
  if (zone === 'UTC') return at;
  const p: Record<string, number> = {};
  for (const { type, value } of clock(zone).formatToParts(at)) p[type] = Number(value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** The moment a wall time happens. When clocks go forward it moves on by the skipped hour; when they go back it is the first of the two. */
export function instant(time: number, zone: string): number {
  if (zone === 'UTC') return time;
  const early = wall(time - DAY, zone) - (time - DAY), late = wall(time + DAY, zone) - (time + DAY);
  if (early === late) return time - early;
  for (const offset of [early, late]) if (wall(time - offset, zone) === time) return time - offset;
  return time - early;
}
