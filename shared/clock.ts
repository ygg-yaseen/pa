/** Times as people read them. `minutes` counts from midnight. */
export type Clock = '12' | '24';
const DAY = 1440, two = (n: number) => String(n).padStart(2, '0');

export function clockText(minutes: number, style: Clock, half = true) {
  const all = Math.floor(((minutes % DAY) + DAY) % DAY), h = Math.floor(all / 60), m = all % 60; // without seconds
  if (style === '24') return `${two(h)}:${two(m)}`;
  return `${h % 12 || 12}${m ? `:${two(m)}` : ''}${half ? (h < 12 ? '\u00a0am' : '\u00a0pm') : ''}`; // a time never breaks over two lines
}
/** 3 – 4:30 pm: names the half of the day once when both ends share it. */
export function rangeText(from: number, to: number, style: Clock) {
  const same = Math.floor(from / (DAY / 2)) === Math.floor(to / (DAY / 2));
  return from === to ? clockText(from, style) : `${clockText(from, style, !same)}\u00a0–\u2060\u00a0${clockText(to, style)}`;
}
