// Sums the planner's screens do. No server or browser needed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayOf } from '../../shared/days.ts';
import { blocks, fit, lanes, type Span } from '../../web/src/apps/planner/layout.ts';
import { describe, presets } from '../../web/src/apps/planner/repeat.ts';

const bar = (key: string, day: number, last: number): Span => ({ key, day, last, from: 0, to: 1440, bar: true });
const at = (key: string, day: number, from: number, to: number): Span => ({ key, day, last: day + Math.floor((to - 1) / 1440), from, to, bar: false });

test('bars and events share the rows of a week without overlapping', () => {
  const placed = lanes([at('c', 12, 600, 660), bar('a', 8, 12), bar('b', 13, 20), at('d', 12, 540, 600)], 10, 7);
  assert.deepEqual(placed.map((p) => [p.entry.key, p.lane, p.first, p.last, p.begins, p.ends]), [['a', 0, 0, 2, false, true], ['b', 0, 3, 6, true, false], ['d', 1, 2, 2, true, true], ['c', 2, 2, 2, true, true]]);
  const two = fit(placed, 7, 2);
  assert.deepEqual([two.shown.map((p) => p.entry.key), two.more], [['a', 'b'], [0, 0, 2, 0, 0, 0, 0]]);
  assert.equal(fit(placed, 7, 3).shown.length, 4);
});

test('events that overlap stand side by side, and use the room they have', () => {
  const list = blocks([at('a', 1, 540, 660), at('b', 1, 600, 720), at('c', 1, 660, 780), at('d', 1, 840, 900)], 1);
  assert.deepEqual(list.map((b) => [b.entry.key, b.column, b.columns, b.width]), [['a', 0, 2, 1], ['b', 1, 2, 1], ['c', 0, 2, 1], ['d', 0, 1, 1]]);
  const wide = blocks([at('a', 1, 540, 600), at('b', 1, 540, 600), at('c', 1, 540, 720), at('d', 1, 630, 700)], 1);
  assert.deepEqual(wide.map((b) => [b.entry.key, b.column, b.columns, b.width]), [['c', 0, 3, 1], ['a', 1, 3, 1], ['b', 2, 3, 1], ['d', 1, 3, 2]]);
  // a late event is cut at midnight and goes on the next day
  const late = at('x', 1, 1380, 1530);
  assert.deepEqual(blocks([late], 1).map((b) => [b.from, b.to, b.begins, b.ends]), [[1380, 1440, true, false]]);
  assert.deepEqual(blocks([late], 2).map((b) => [b.from, b.to, b.begins, b.ends]), [[0, 90, false, true]]);
  // many random days: nothing in the same column overlaps
  let n = 3; const rnd = (k: number) => { n = (n * 48271) % 2147483647; return n % k; };
  for (let i = 0; i < 300; i++) {
    const day = blocks(Array.from({ length: 1 + rnd(14) }, (_, k) => { const from = rnd(90) * 15; return at(String(k), 1, from, Math.min(1440, from + 5 + rnd(200))); }), 1);
    for (const a of day) for (const b of day) if (a !== b && a.from < Math.max(b.to, b.from + 20) && b.from < Math.max(a.to, a.from + 20)) assert.ok(a.column + a.width <= b.column || b.column + b.width <= a.column, JSON.stringify(day));
  }
});

test('repeats are put into words', () => {
  const xmas = dayOf('2026-12-25');
  assert.deepEqual(presets(xmas).map((p) => p.label), ['Every day', 'Every week on Friday', 'Every weekday', 'Every month on the 25th', 'Every month on the fourth Friday', 'Every month on the last Friday', 'Every year on 25 December']);
  assert.equal(describe('FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO;UNTIL=20270301', xmas), 'Every 2 weeks on Monday and Friday, until 1 Mar 2027');
  assert.equal(describe('FREQ=MONTHLY;BYMONTHDAY=1,-1;COUNT=4', xmas), 'Every month on the 1st and last day, 4 times');
  assert.equal(describe('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', xmas), 'Every month on the last weekday');
  assert.equal(describe('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', xmas), 'Every year on the fourth Thursday of November');
  assert.equal(describe('FREQ=HOURLY', xmas), 'Repeats');
});
