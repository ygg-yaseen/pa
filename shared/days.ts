/** Calendar days as numbers counted from 1970-01-01, so the next day is always one more. */
export const DAY = 86_400_000;
export const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
export const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** Whether there is such a day, written like 2026-12-25. */
export const isDate = (date: string) => { const d = dayOf(date); return Number.isFinite(d) && dateOf(d) === date; };
/** 0 is Sunday. */
export const weekday = (day: number) => (((day + 4) % 7) + 7) % 7;
/** Months are counted from 0. */
export function ymd(day: number) {
  const d = new Date(day * DAY);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
}
export const dayAt = (y: number, m: number, d: number) => Date.UTC(y, m, d) / DAY;
export const monthLength = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
