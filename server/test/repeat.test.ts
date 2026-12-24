// The examples printed in the iCalendar standard (RFC 5545, 3.8.5.3), with their published answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateOf, dayOf } from '../../shared/days.ts';
import { firstDay, formatRule, moveRule, nextDue, parseRule, pinRule, ruleDays } from '../../shared/repeat.ts';

const days = (rule: string, start: string, n: number) => ruleDays(parseRule(rule)!, dayOf(start), dayOf(start), dayOf(start) + 5000).slice(0, n).map(dateOf);
const years = (o: Record<number, string>) => Object.entries(o).flatMap(([y, list]) => list.split(' ').map((d) => `${y}-${d}`));

const examples: [string, string, Record<number, string>][] = [
  ['FREQ=DAILY;INTERVAL=10;COUNT=5', '1997-09-02', { 1997: '09-02 09-12 09-22 10-02 10-12' }],
  ['FREQ=WEEKLY;COUNT=10;WKST=SU;BYDAY=TU,TH', '1997-09-02', { 1997: '09-02 09-04 09-09 09-11 09-16 09-18 09-23 09-25 09-30 10-02' }],
  ['FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH', '1997-09-02', { 1997: '09-02 09-04 09-16 09-18 09-30 10-02 10-14 10-16' }],
  ['FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO', '1997-08-05', { 1997: '08-05 08-10 08-19 08-24' }],
  ['FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU', '1997-08-05', { 1997: '08-05 08-17 08-19 08-31' }],
  ['FREQ=MONTHLY;COUNT=10;BYDAY=1FR', '1997-09-05', { 1997: '09-05 10-03 11-07 12-05', 1998: '01-02 02-06 03-06 04-03 05-01 06-05' }],
  ['FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU', '1997-09-07', { 1997: '09-07 09-28 11-02 11-30', 1998: '01-04 01-25 03-01 03-29 05-03 05-31' }],
  ['FREQ=MONTHLY;COUNT=6;BYDAY=-2MO', '1997-09-22', { 1997: '09-22 10-20 11-17 12-22', 1998: '01-19 02-16' }],
  ['FREQ=MONTHLY;BYMONTHDAY=-3', '1997-09-28', { 1997: '09-28 10-29 11-28 12-29', 1998: '01-29 02-26' }],
  ['FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1', '1997-09-30', { 1997: '09-30 10-01 10-31 11-01 11-30 12-01 12-31', 1998: '01-01 01-31 02-01' }],
  ['FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15', '1997-09-10', { 1997: '09-10 09-11 09-12 09-13 09-14 09-15', 1999: '03-10 03-11 03-12 03-13' }],
  ['FREQ=YEARLY;COUNT=10;BYMONTH=6,7', '1997-06-10', { 1997: '06-10 07-10', 1998: '06-10 07-10', 1999: '06-10 07-10', 2000: '06-10 07-10', 2001: '06-10 07-10' }],
  ['FREQ=YEARLY;INTERVAL=3;COUNT=10;BYYEARDAY=1,100,200', '1997-01-01', { 1997: '01-01 04-10 07-19', 2000: '01-01 04-09 07-18', 2003: '01-01 04-10 07-19', 2006: '01-01' }],
  ['FREQ=YEARLY;BYDAY=20MO', '1997-05-19', { 1997: '05-19', 1998: '05-18', 1999: '05-17' }],
  ['FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO', '1997-05-12', { 1997: '05-12', 1998: '05-11', 1999: '05-17' }],
  ['FREQ=YEARLY;BYMONTH=3;BYDAY=TH', '1997-03-13', { 1997: '03-13 03-20 03-27', 1998: '03-05 03-12 03-19 03-26', 1999: '03-04 03-11 03-18 03-25' }],
  ['FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', '1998-02-13', { 1998: '02-13 03-13 11-13', 1999: '08-13', 2000: '10-13' }],
  ['FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13', '1997-09-13', { 1997: '09-13 10-11 11-08 12-13', 1998: '01-10 02-07 03-07 04-11 05-09 06-13' }],
  ['FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8', '1996-11-05', { 1996: '11-05', 2000: '11-07', 2004: '11-02' }],
  ['FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3', '1997-09-04', { 1997: '09-04 10-07 11-06' }],
  ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2', '1997-09-29', { 1997: '09-29 10-30 11-27 12-30', 1998: '01-29 02-26 03-30' }],
  ['FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5', '2007-01-15', { 2007: '01-15 01-30 02-15 03-15 03-30' }],
];
test('the examples of the iCalendar standard', () => {
  for (const [rule, start, answer] of examples) {
    const want = years(answer);
    assert.deepEqual(days(rule, start, want.length), want, rule);
  }
});

test('starting late gives the same days, and the first day always counts', () => {
  const rule = parseRule('FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,TH')!, start = dayOf('2020-01-02');
  const all = ruleDays(rule, start, start, dayOf('2027-01-01')), late = dayOf('2026-06-01');
  assert.deepEqual(ruleDays(rule, start, late, dayOf('2027-01-01')), all.filter((d) => d >= late));
  // 23 Dec 2026 is a Wednesday, so a Monday rule skips it, but it is where the series begins
  assert.deepEqual(days('FREQ=WEEKLY;BYDAY=MO;COUNT=3', '2026-12-23', 9), ['2026-12-23', '2026-12-28', '2027-01-04']);
  assert.equal(dateOf(firstDay(parseRule('FREQ=WEEKLY;BYDAY=MO')!, dayOf('2026-12-23'))), '2026-12-28');
  assert.deepEqual(days('FREQ=YEARLY', '2024-02-29', 3), ['2024-02-29', '2028-02-29', '2032-02-29']);
  assert.deepEqual(days('FREQ=MONTHLY;BYMONTHDAY=30;BYMONTH=2', '2026-01-05', 3), ['2026-01-05']); // 30 February never comes
});

test('rules are read strictly and written back the same', () => {
  for (const bad of ['', 'FREQ=HOURLY', 'FREQ=DAILY;INTERVAL=0', 'FREQ=WEEKLY;BYDAY=XX', 'FREQ=MONTHLY;BYMONTHDAY=32', 'FREQ=DAILY;UNTIL=soon', 'FREQ=DAILY;UNTIL=20269999', 'FREQ=DAILY;UNTIL=20260230T100000Z', 'FREQ=DAILY;BYHOUR=9,17']) assert.equal(parseRule(bad), null, bad);
  for (const same of ['FREQ=DAILY', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;UNTIL=20270101', 'FREQ=MONTHLY;BYDAY=-1FR;COUNT=4', 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25;WKST=SU']) assert.equal(formatRule(parseRule(`RRULE:${same}`)!), same);
});

test('a rule follows when one of its days moves', () => {
  const move = (rule: string, from: string, to: string) => formatRule(moveRule(parseRule(rule)!, dayOf(from), dayOf(to)));
  assert.equal(move('FREQ=WEEKLY;BYDAY=WE', '2026-12-23', '2026-12-24'), 'FREQ=WEEKLY;BYDAY=TH');
  assert.equal(move('FREQ=WEEKLY;BYDAY=MO,WE,FR', '2026-12-23', '2026-12-24'), 'FREQ=WEEKLY;BYDAY=MO,TH,FR');
  assert.equal(move('FREQ=MONTHLY;BYMONTHDAY=25', '2026-12-25', '2026-12-27'), 'FREQ=MONTHLY;BYMONTHDAY=27');
  assert.equal(move('FREQ=MONTHLY;BYDAY=2TU', '2026-12-08', '2026-12-16'), 'FREQ=MONTHLY;BYDAY=3WE');
  assert.equal(move('FREQ=MONTHLY;BYDAY=-1FR', '2026-12-25', '2026-12-31'), 'FREQ=MONTHLY;BYDAY=-1TH');
  assert.equal(move('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-11-30', '2026-12-31'), 'FREQ=MONTHLY;BYMONTHDAY=-1');
  assert.equal(move('FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=31', '2026-12-31', '2027-01-01'), 'FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1');
  assert.equal(move('FREQ=DAILY', '2026-12-31', '2027-01-01'), 'FREQ=DAILY');
});

test('the next day of a repeating task', () => {
  const next = (rule: string, due: string, today = '2026-12-25') => { const n = nextDue(rule, due, today); return n && `${n.due} ${n.rule}`; };
  assert.equal(next('FREQ=DAILY', '2026-12-20'), '2026-12-26 FREQ=DAILY'); // late: not once for every day missed
  assert.equal(next('FREQ=DAILY', '2026-12-28'), '2026-12-29 FREQ=DAILY'); // early
  assert.equal(next('FREQ=DAILY;INTERVAL=3', '2026-12-20'), '2026-12-26 FREQ=DAILY;INTERVAL=3');
  assert.equal(next('FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', '2026-12-25', '2027-01-02'), '2027-01-08 FREQ=WEEKLY;INTERVAL=2;BYDAY=FR');
  assert.equal(next('FREQ=WEEKLY;BYDAY=WE', '2026-12-26', '2026-12-26'), '2026-12-30 FREQ=WEEKLY;BYDAY=WE'); // put off to a Saturday
  assert.equal(next('FREQ=MONTHLY;BYMONTHDAY=31', '2026-12-31', '2026-12-31'), '2027-01-31 FREQ=MONTHLY;BYMONTHDAY=31');
  assert.equal(next('FREQ=MONTHLY;BYMONTHDAY=-1', '2027-01-31', '2027-01-31'), '2027-02-28 FREQ=MONTHLY;BYMONTHDAY=-1');
  assert.equal(next('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', '2028-02-29', '2028-02-29'), '2032-02-29 FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29');
  assert.equal(next('FREQ=DAILY;COUNT=3', '2026-12-25'), '2026-12-26 FREQ=DAILY;COUNT=2');
  assert.equal(next('FREQ=DAILY;COUNT=3', '2026-12-20'), null); // all three days have gone by
  assert.equal(next('FREQ=DAILY;COUNT=1', '2026-12-25'), null);
  assert.equal(next('FREQ=WEEKLY;BYDAY=FR;UNTIL=20261231', '2026-12-25'), null);
});
test('a repeating task keeps its day', () => {
  assert.equal(pinRule('FREQ=WEEKLY', '2026-12-25'), 'FREQ=WEEKLY;BYDAY=FR');
  assert.equal(pinRule('FREQ=MONTHLY;INTERVAL=2', '2026-12-25'), 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=25');
  assert.equal(pinRule('FREQ=YEARLY', '2026-12-25'), 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25');
  assert.equal(pinRule('FREQ=WEEKLY;BYDAY=MO', '2026-12-25'), 'FREQ=WEEKLY;BYDAY=MO');
  assert.equal(pinRule('FREQ=DAILY', '2026-12-25'), 'FREQ=DAILY');
});
