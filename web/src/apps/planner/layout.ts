/** Where events go on a page: pure sums, no screen involved. */
/** `low`: goes below everything else, as a finished task does. */
export type Span = { key: string; day: number; last: number; from: number; to: number; bar: boolean; low?: boolean };
export type Placed<T> = { entry: T; lane: number; first: number; last: number; begins: boolean; ends: boolean };

/** What spans days comes first, then by time, so that bars sit at the top and days read downwards. */
export const byPlace = (a: Span, b: Span) => Number(a.low ?? false) - Number(b.low ?? false) || Number(b.bar) - Number(a.bar) || (a.bar ? a.day - b.day || b.last - a.last : a.day - b.day || a.from - b.from || b.to - a.to) || a.key.localeCompare(b.key);

/** Packs entries into rows across a week (or any run of days). Columns are counted from 0. */
export function lanes<T extends Span>(entries: T[], begin: number, days: number): Placed<T>[] {
  const taken: boolean[][] = [];
  return entries.filter((e) => e.day < begin + days && e.last >= begin).sort(byPlace).map((entry) => {
    const first = Math.max(0, entry.day - begin), last = Math.min(days - 1, entry.last - begin);
    let lane = 0;
    while (taken[lane]?.slice(first, last + 1).some(Boolean)) lane++;
    taken[lane] ??= Array(days).fill(false);
    for (let c = first; c <= last; c++) taken[lane][c] = true;
    return { entry, lane, first, last, begins: entry.day >= begin, ends: entry.last < begin + days };
  });
}

/** What fits in a week with room for `room` rows: full days give their last row to a count of the rest. */
export function fit<T>(placed: Placed<T>[], days: number, room: number) {
  const here = (c: number) => placed.filter((p) => p.first <= c && p.last >= c);
  const limit = Array.from({ length: days }, (_, c) => (here(c).some((p) => p.lane >= room) ? room - 1 : room));
  const shown = placed.filter((p) => { for (let c = p.first; c <= p.last; c++) if (p.lane >= limit[c]) return false; return true; });
  const set = new Set(shown);
  return { shown, more: Array.from({ length: days }, (_, c) => here(c).filter((p) => !set.has(p)).length) };
}

export type Block<T> = { entry: T; from: number; to: number; begins: boolean; ends: boolean; column: number; columns: number; width: number };
/** Timed entries of one day, side by side where they overlap. `least` is the shortest a block is drawn, in minutes. */
export function blocks<T extends Span>(entries: T[], day: number, least = 20): Block<T>[] {
  const list = entries.filter((e) => !e.bar && e.day <= day && e.last >= day).map((entry) => {
    const shift = (day - entry.day) * 1440, from = Math.max(0, entry.from - shift), to = Math.min(1440, entry.to - shift);
    return { entry, from, to: Math.max(to, Math.min(1440, from + 1)), begins: entry.day === day, ends: entry.to - shift <= 1440, column: 0, columns: 1, width: 1 };
  }).sort((a, b) => a.from - b.from || b.to - a.to || a.entry.key.localeCompare(b.entry.key));
  const bottom = (b: Block<T>) => Math.max(b.to, b.from + least);
  let group: Block<T>[] = [], end = -1;
  const close = () => {
    const columns = Math.max(0, ...group.map((b) => b.column + 1));
    for (const b of group) {
      b.columns = columns;
      // Widen into the free columns on the right.
      while (b.column + b.width < columns && !group.some((o) => o.column === b.column + b.width && o.from < bottom(b) && bottom(o) > b.from)) b.width++;
    }
    group = [];
  };
  for (const b of list) {
    if (b.from >= end) close();
    while (group.some((o) => o.column === b.column && bottom(o) > b.from)) b.column++;
    group.push(b);
    end = Math.max(group.length === 1 ? -1 : end, bottom(b));
  }
  close();
  return list;
}
