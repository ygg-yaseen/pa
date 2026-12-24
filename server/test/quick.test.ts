// Quick add: what a line of text is understood as. Today is Friday 25 December 2026, 10 in the morning.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateOf, dayOf } from '../../shared/days.ts';
import { type Part, readQuick } from '../../web/src/apps/planner/quick.ts';

const lists = [{ id: 1, name: 'My tasks' }, { id: 2, name: 'Home' }, { id: 3, name: 'Work' }, { id: 4, name: 'Work trips' }];
function read(line: string, skip: Part[] = [], today = '2026-12-25', now = 600) {
  const q = readQuick(line, { today: dayOf(today), now, lists, skip });
  const time = q.time === null ? '' : ` ${String(Math.floor(q.time / 60)).padStart(2, '0')}:${String(q.time % 60).padStart(2, '0')}`;
  return [q.title, `${q.due === null ? '' : dateOf(q.due)}${time}`, q.minutes ? `${q.minutes}m` : '', q.rule ?? '', q.priority ? '!'.repeat(q.priority) : '', q.list ? `#${q.list}` : ''].join(' | ').replace(/( \| )+$/, '');
}
const all = (cases: Record<string, string>) => { for (const [line, wanted] of Object.entries(cases)) assert.equal(read(line), wanted, `"${line}"`); };

test('days', () => all({
  'Buy milk': 'Buy milk',
  'Buy milk today': 'Buy milk | 2026-12-25',
  'Buy milk tomorrow': 'Buy milk | 2026-12-26',
  'Tomorrow buy milk': 'Buy milk | 2026-12-26',
  'Remind me to buy milk tomorrow!': 'Buy milk! | 2026-12-26',
  'buy milk, tomorrow, and eggs': 'buy milk, and eggs | 2026-12-26',
  'Buy milk day after tomorrow': 'Buy milk | 2026-12-27',
  'Call mum on sunday': 'Call mum | 2026-12-27',
  'Call mum sun': 'Call mum | 2026-12-27',
  'Call mum on friday': 'Call mum | 2027-01-01',
  'Call mum next wed': 'Call mum | 2026-12-30',
  'Plan next week': 'Plan | 2026-12-28',
  'Taxes next month': 'Taxes | 2027-01-01',
  'Clean the car this weekend': 'Clean the car | 2026-12-26',
  'Renew passport in 3 weeks': 'Renew passport | 2027-01-15',
  'Renew passport in two months': 'Renew passport | 2027-02-25',
  'Send form by 5 jan': 'Send form | 2027-01-05',
  'Send form Jan 5th': 'Send form | 2027-01-05',
  'Send form 31 december 2026': 'Send form | 2026-12-31',
  'Send form 24 dec': 'Send form | 2027-12-24',
  'Send form on 5/1': 'Send form | 2027-01-05',
  'Send form 05/01/2027': 'Send form | 2027-01-05',
  'Send form 2027-01-05': 'Send form | 2027-01-05',
  'Pay rent on the 1st': 'Pay rent | 2027-01-01',
  'Pay rent on 28th': 'Pay rent | 2026-12-28',
  'Report end of month': 'Report | 2026-12-31',
  'Taxes by end of march': 'Taxes | 2027-03-31',
  'Doctor 26/12 5pm': 'Doctor | 2026-12-26 17:00',
  'Doctor 26th 5pm': 'Doctor | 2026-12-26 17:00',
  'Service car coming saturday': 'Service car | 2026-12-26',
  'Follow up after a week': 'Follow up | 2027-01-01',
  'Vacation from 10 jan to 15 jan': 'Vacation from 10 jan to 15 jan',
  'Vacation 10 to 15 jan': 'Vacation 10 to 15 jan',
  'Call today or tomorrow': 'Call today or tomorrow',
  'Prepare for monday meeting on sunday': 'Prepare for monday meeting | 2026-12-27',
  'Party fri 25 dec': 'Party | 2026-12-25',
  'Party Friday, 1 January': 'Party | 2027-01-01',
  'Party 1 jan (Fri)': 'Party | 2027-01-01',
  'Dinner sat 2nd': 'Dinner | 2027-01-02',
  'Mon: submit report': 'Submit report | 2026-12-28',
  'Holiday mon-wed': 'Holiday mon-wed',
  'Shopping sat or sun': 'Shopping sat or sun',
  'Compare Monday and Tuesday sales': 'Compare Monday and Tuesday sales',
}));

test('a short day name before a time', () => all({
  'Dentist tue 3pm': 'Dentist | 2026-12-29 15:00',
  'Tue 3pm dentist': 'Dentist | 2026-12-29 15:00',
  'Call mum sat at 9': 'Call mum | 2026-12-26 09:00',
  'Lunch with Asha tue 1pm-2pm': 'Lunch with Asha | 2026-12-29 13:00 | 60m',
  'Standup mon 10-10:30': 'Standup | 2026-12-28 10:00 | 30m',
  'Standup mon 10:30-11': 'Standup | 2026-12-28 10:30 | 30m',
  'Meeting thu 15:30': 'Meeting | 2026-12-31 15:30',
  'Meeting thu noon': 'Meeting | 2026-12-31 12:00',
  'Run sat morning': 'Run | 2026-12-26 09:00',
  'Party 1 jan fri 7pm': 'Party | 2027-01-01 19:00',
  'Prune the roses sat 9am every 2 weeks': 'Prune the roses | 2026-12-26 09:00 |  | FREQ=WEEKLY;INTERVAL=2',
}));

test('times and lengths', () => all({
  'Dentist 4pm': 'Dentist | 2026-12-25 16:00',
  'Dentist 9am': 'Dentist | 2026-12-26 09:00', // nine is over today
  'Dentist tomorrow at 9.30 am': 'Dentist | 2026-12-26 09:30',
  'Dentist tomorrow 16:45': 'Dentist | 2026-12-26 16:45',
  'Dentist tomorrow at 5': 'Dentist | 2026-12-26 17:00',
  'Dentist at 9 tomorrow': 'Dentist | 2026-12-26 09:00',
  'Lunch tomorrow noon': 'Lunch | 2026-12-26 12:00',
  'Film tonight': 'Film | 2026-12-25 20:00',
  'Film tonight 9:15 pm': 'Film | 2026-12-25 21:15',
  'Run tomorrow morning': 'Run | 2026-12-26 09:00',
  'Read this evening': 'Read | 2026-12-25 18:00',
  'Call back in 20 minutes': 'Call back | 2026-12-25 10:20',
  'Call back in an hour': 'Call back | 2026-12-25 11:00',
  'Review 3-4pm': 'Review | 2026-12-25 15:00 | 60m',
  'Review 11-1pm tomorrow': 'Review | 2026-12-26 11:00 | 120m',
  'Review tomorrow from 3pm to 4:30pm': 'Review | 2026-12-26 15:00 | 90m',
  'Review tomorrow 15:00-16:30': 'Review | 2026-12-26 15:00 | 90m',
  'Dentist tomorrow 4pm for 45 min': 'Dentist | 2026-12-26 16:00 | 45m',
  'Walk for half an hour': 'Walk |  | 30m',
  'Study 2 hours': 'Study |  | 120m',
  'Study for 1.5h': 'Study |  | 90m',
  'Study 1h 30m': 'Study |  | 90m',
}));

test('a clock time with a part of the day', () => all({
  'Call mum tonight at 9': 'Call mum | 2026-12-25 21:00',
  'Call mum at 9:30 tonight': 'Call mum | 2026-12-25 21:30',
  'Meet Arun at 5 in the evening': 'Meet Arun | 2026-12-25 17:00',
  'Meet Arun at 5:30 in the evening tomorrow': 'Meet Arun | 2026-12-26 17:30',
  'Meet Arun tomorrow morning at 8': 'Meet Arun | 2026-12-26 08:00',
  'Meet Arun tomorrow evening 7pm': 'Meet Arun | 2026-12-26 19:00',
  'Film sat night 9': 'Film | 2026-12-26 21:00',
  'Journal every night at 10': 'Journal | 2026-12-25 22:00 |  | FREQ=DAILY',
  'Walk every morning at 6:30': 'Walk | 2026-12-26 06:30 |  | FREQ=DAILY',
  'Dentist tomorrow at half past 3': 'Dentist | 2026-12-26 15:30',
  'Dentist quarter to 4': 'Dentist | 2026-12-25 15:45',
  'Movie night': 'Movie night',
}));

test('repeats', () => all({
  'Water plants every 3 days': 'Water plants | 2026-12-25 |  | FREQ=DAILY;INTERVAL=3',
  'Stretch daily': 'Stretch | 2026-12-25 |  | FREQ=DAILY',
  'Stretch every day 7am': 'Stretch | 2026-12-26 07:00 |  | FREQ=DAILY',
  'Backup every sunday 9pm': 'Backup | 2026-12-27 21:00 |  | FREQ=WEEKLY;BYDAY=SU',
  'Gym every mon, wed and fri 7am for 1h': 'Gym | 2026-12-28 07:00 | 60m | FREQ=WEEKLY;BYDAY=MO,WE,FR',
  'Gym mon wed fri 7am': 'Gym | 2026-12-28 07:00 |  | FREQ=WEEKLY;BYDAY=MO,WE,FR',
  'Gym every tue thu': 'Gym | 2026-12-29 |  | FREQ=WEEKLY;BYDAY=TU,TH',
  'Gym every mon-fri': 'Gym | 2026-12-25 |  | FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  'Standup every weekday 10:30am for 15 min': 'Standup | 2026-12-25 10:30 | 15m | FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  'Bins on tuesdays': 'Bins | 2026-12-29 |  | FREQ=WEEKLY;BYDAY=TU',
  'Review every 2 weeks on friday': 'Review | 2026-12-25 |  | FREQ=WEEKLY;INTERVAL=2;BYDAY=FR',
  'Review every other friday': 'Review | 2026-12-25 |  | FREQ=WEEKLY;INTERVAL=2;BYDAY=FR',
  'Pay rent every month on the 1st 9am': 'Pay rent | 2027-01-01 09:00 |  | FREQ=MONTHLY;BYMONTHDAY=1',
  'Pay rent on the 5th of every month': 'Pay rent | 2027-01-05 |  | FREQ=MONTHLY;BYMONTHDAY=5',
  'Standup every day except sat and sun 10:30am': 'Standup | 2026-12-25 10:30 |  | FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  'Pay rent every 5th of the month': 'Pay rent | 2027-01-05 |  | FREQ=MONTHLY;BYMONTHDAY=5',
  'Pay rent every 5th': 'Pay rent | 2027-01-05 |  | FREQ=MONTHLY;BYMONTHDAY=5',
  'Close the books every month on the last day': 'Close the books | 2026-12-31 |  | FREQ=MONTHLY;BYMONTHDAY=-1',
  'Club every last friday': 'Club | 2026-12-25 |  | FREQ=MONTHLY;BYDAY=-1FR',
  'Club every second friday of the month': 'Club | 2027-01-08 |  | FREQ=MONTHLY;BYDAY=2FR',
  "Ravi's birthday every 12 march": "Ravi's birthday | 2027-03-12 |  | FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=12",
  'Medicine daily at 9pm until 31 jan': 'Medicine | 2026-12-25 21:00 |  | FREQ=DAILY;UNTIL=20270131',
  'Medicine every day 10 times': 'Medicine | 2026-12-25 |  | FREQ=DAILY;COUNT=10',
  'Journal every evening': 'Journal | 2026-12-25 18:00 |  | FREQ=DAILY',
  'Pay rent tomorrow 5pm every month': 'Pay rent | 2026-12-26 17:00 |  | FREQ=MONTHLY',
  'Pay school fees every 3 months from 5 jan': 'Pay school fees | 2027-01-05 |  | FREQ=MONTHLY;INTERVAL=3',
}));

test('priority and lists', () => all({
  'Pay rent !high #home': 'Pay rent |  |  |  | !!! | #2',
  'Pay rent !! #Work trips tomorrow': 'Pay rent | 2026-12-26 |  |  | !! | #4',
  'Pay rent #mytasks !': 'Pay rent |  |  |  | ! | #1',
  'Pay rent #hom': 'Pay rent |  |  |  |  | #2',
  'Pay rent #garden': 'Pay rent #garden',
  'Wow! Nice': 'Wow! Nice',
}));

test('ordinary words stay as they are', () => all({
  'Buy sun cream': 'Buy sun cream',
  'Meet Sunita at Monday.com': 'Meet Sunita at Monday.com',
  'Read chapter 5': 'Read chapter 5',
  'Order 2-3 lamps': 'Order 2-3 lamps',
  'Read John 3:16-18': 'Read John 3:16-18',
  'Update sat nav maps': 'Update sat nav maps',
  'Sun, sea and sand': 'Sun, sea and sand',
  '1:1 with Asha': '1:1 with Asha',
  'Add 1/2 cup sugar': 'Add 1/2 cup sugar',
  'May need a haircut': 'May need a haircut',
  'Morning walk': 'Morning walk',
  'Look at https://x.com/2026-12-25/today': 'Look at https://x.com/2026-12-25/today',
  'Upgrade to v2.5': 'Upgrade to v2.5',
  'Second opinion on the 5th floor': 'Second opinion on the 5th floor',
}));

test('a part can be left alone', () => {
  assert.equal(read('Film tonight', ['time']), 'Film | 2026-12-25');
  assert.equal(read('Journal every evening', ['time']), 'Journal | 2026-12-25 |  | FREQ=DAILY');
  assert.equal(read('Gym mon wed 7am', ['rule']), 'Gym mon wed | 2026-12-26 07:00');
  assert.equal(read('Watch Friday night lights', ['due']), 'Watch Friday night lights');
  assert.equal(read('Dentist tomorrow 4pm', ['time']), 'Dentist 4pm | 2026-12-26');
  assert.equal(read('Pay rent every month !high', ['rule', 'priority']), 'Pay rent every month !high');
});

test('a line on the page of another day belongs to that day', () => {
  const on = (line: string, day: string) => { const q = readQuick(line, { today: dayOf('2026-12-25'), now: 600, day: dayOf(day), lists }); return `${q.title} | ${q.due === null ? '' : dateOf(q.due)}${q.rule ? ` | ${q.rule}` : ''}`; };
  assert.equal(on('Call mum 8am', '2026-12-29'), 'Call mum | 2026-12-29');
  assert.equal(on('Call mum 8am', '2026-12-25'), 'Call mum | 2026-12-26');
  assert.equal(on('Stretch every day', '2026-12-29'), 'Stretch | 2026-12-29 | FREQ=DAILY');
  assert.equal(on('Call mum tomorrow 8am', '2026-12-29'), 'Call mum | 2026-12-26');
});
