import assert from 'node:assert/strict';
import { before, beforeEach, test } from 'node:test';
import { calendar, consent, expirePasses, google, insert, keyFile, patch, read, remove, shown } from './google.ts';
import { agree, call, days, events, idOf, ME, ok, origin, P, q, setUp, settle, signIn, span, sync, timed, userDb, zone } from './google-side.ts';

const { startSync, stopSync } = await import('../apps/planner/google/sync.ts');
setUp();
calendar('family@group', { summary: 'Family', backgroundColor: '#D50000' });
calendar('days@group', { summary: 'Holidays', accessRole: 'reader' });
calendar('off@group', { summary: 'Not ticked', selected: false });

const named = async (title: string, from?: string, to?: string) => (await events(from, to)).filter((e: any) => e.title === title);
const add = async (title: string, more: object, cal = ME) => (await ok('POST', `${P}/events`, { calendar_id: await idOf(cal), title, ...more })).id as number;
const inGoogle = (title: string, cal = ME) => [...google.calendars.get(cal)!.events.values()].filter((e) => e.summary === title && e.status !== 'cancelled');
const gTimed = (summary: string, start: string, end: string, more = {}) => insert(ME, { summary, start: { dateTime: start, timeZone: zone }, end: { dateTime: end, timeZone: zone }, ...more });
const visit = async (path: string) => fetch(origin.url.replace('/api', '') + path);

before(async () => {
  gTimed('Dentist', '2026-12-28T10:00:00+05:30', '2026-12-28T10:30:00+05:30', { location: 'Clinic', colorId: '4', description: 'Bring <b>papers</b><br>and &amp; the card' });
  insert(ME, { summary: 'Trip', start: { date: '2026-12-30' }, end: { date: '2027-01-02' }, transparency: 'transparent' });
  const weekly = gTimed('Class', '2026-12-07T18:00:00+05:30', '2026-12-07T19:00:00+05:30', { recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] });
  patch(ME, `${weekly.id}_20261214T123000Z`, { summary: 'Class (long)', end: { dateTime: '2026-12-14T20:00:00+05:30', timeZone: zone } });
  remove(ME, `${weekly.id}_20261221T123000Z`);
  insert('days@group', { summary: 'New Year', start: { date: '2027-01-01' }, end: { date: '2027-01-02' } });
  insert('family@group', { summary: 'Dinner', start: { dateTime: '2026-12-31T20:00:00+05:30' }, end: { dateTime: '2026-12-31T23:00:00+05:30' } });
});
beforeEach(() => { google.failures = []; google.offline = false; });

test('connecting: the key file, the sign-in and the first look', async () => {
  assert.equal((await ok('GET', `${P}/google`)).client, null);
  assert.equal((await call('POST', `${P}/google/sign-in`)).status, 409);
  assert.match((await call('PUT', `${P}/google/client`, { web: {} })).data.error, /Desktop app/);
  assert.equal((await call('PUT', `${P}/google/client`, { hello: 1 })).status, 400);
  assert.deepEqual((await ok('PUT', `${P}/google/client`, keyFile)).client, { project: 'made-up' });

  // Nothing readable is kept in the database.
  const kept = JSON.stringify(await q('select * from pl_google'));
  assert.ok(!kept.includes('not-a-real-secret'));

  const { url } = await ok('POST', `${P}/google/sign-in`);
  const said = new URL(url).searchParams;
  assert.match(said.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await visit('/?state=made-up&code=x')).status, 400);
  assert.match(await (await visit(`/?state=${said.get('state')}&error=access_denied`)).text(), /Nothing was connected/);

  // A box that was not ticked
  const scopes = google.scopes;
  google.scopes = scopes.split(' ')[0];
  assert.match(await (await signIn()).text(), /tick every box/);
  assert.equal((await ok('GET', `${P}/google`)).connected, false);
  google.scopes = scopes;

  const back = consent((await ok('POST', `${P}/google/sign-in`)).url);
  assert.match(await (await fetch(back)).text(), /is connected/);
  assert.equal((await fetch(back)).status, 400, 'an address works once');
  const s = await sync();
  assert.deepEqual([s.connected, s.email, s.problem, s.waiting, s.refused], [true, ME, null, 0, []]);

  const { calendars, settings, google: brief } = await ok('GET', `${P}/meta`);
  assert.deepEqual(calendars.map((c: any) => [c.name, c.writable, c.color, c.reminders]), [['Me', true, '#0b8043', [30]], ['Family', true, '#d50000', [30]], ['Holidays', false, '#0b8043', [30]]], 'the unused calendar of PA made room');
  assert.equal(settings.default_calendar, await idOf(ME));
  assert.equal(brief.email, ME);

  const [dentist] = await named('Dentist');
  assert.deepEqual([dentist.start, dentist.location, dentist.color, dentist.notes, dentist.reminders], ['2026-12-28T04:30:00.000Z', 'Clinic', 4, 'Bring papers\nand & the card', null]);
  assert.deepEqual((await named('Trip')).map((e: any) => [e.start, e.end, e.busy]), [['2026-12-30', '2027-01-01', false]]);
  assert.deepEqual((await named('Class')).map((e: any) => e.start.slice(0, 10)), ['2026-12-07', '2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
  assert.equal((await named('Class (long)'))[0].origin, '2026-12-14T12:30:00Z');
  for (const c of [ME, 'family@group', 'days@group']) await agree(c);
});

test('what is added, changed and deleted in PA goes to Google', async () => {
  const id = await add('Lunch', timed('2026-12-26T13:00:00+05:30', '2026-12-26T14:00:00+05:30', { notes: 'At noon', color: 7, reminders: [5, 60] }));
  await sync();
  const [g] = inGoogle('Lunch');
  assert.deepEqual([g.start?.dateTime, g.start?.timeZone, g.description, g.colorId, g.reminders], ['2026-12-26T13:00:00+05:30', zone, 'At noon', '7', { useDefault: false, overrides: [{ method: 'popup', minutes: 5 }, { method: 'popup', minutes: 60 }] }]);

  await ok('PATCH', `${P}/events/${id}`, { title: 'Late lunch', notes: null, color: null, reminders: null, ...days('2026-12-26', '2026-12-27') });
  await sync();
  const now = read(ME, g.id);
  assert.deepEqual([now.summary, now.description, now.colorId, now.reminders, now.start, now.end], ['Late lunch', undefined, undefined, { useDefault: true }, { date: '2026-12-26' }, { date: '2026-12-28' }]);

  await ok('PATCH', `${P}/events/${id}`, { calendar_id: await idOf('family@group') });
  await sync();
  assert.equal(inGoogle('Late lunch').length, 0);
  assert.equal(inGoogle('Late lunch', 'family@group')[0].id, g.id);

  // Google hears of a deletion only when it can no longer be undone.
  const { undo } = await ok('DELETE', `${P}/events/${id}`);
  await sync();
  assert.equal(inGoogle('Late lunch', 'family@group').length, 1);
  await ok('POST', `${P}/undo`, { undo });
  await settle();
  assert.equal(inGoogle('Late lunch', 'family@group').length, 1);
  await ok('DELETE', `${P}/events/${id}`);
  await settle();
  assert.equal(inGoogle('Late lunch', 'family@group').length, 0);
  assert.deepEqual(await q('select 1 from pl_event where id=$1', [id]), [], 'and then it is gone for good');
  assert.deepEqual(google.mails, [], 'nobody is mailed');
});

test('what is added, changed and deleted in Google comes to PA', async () => {
  const g = gTimed('Call', '2027-01-05T09:00:00+05:30', '2027-01-05T09:30:00+05:30', { attendees: [{ email: ME, self: true, responseStatus: 'accepted' }, { email: 'b@example.com', displayName: 'B', responseStatus: 'needsAction' }], hangoutLink: 'https://meet.example.com/abc' });
  await sync();
  const [e] = await named('Call');
  assert.deepEqual([e.google.call, e.google.answer, e.google.guests.length, e.google.locked], ['https://meet.example.com/abc', 'accepted', 2, undefined]);
  patch(ME, g.id, { summary: 'Longer call', end: { dateTime: '2027-01-05T10:00:00+05:30' } });
  await sync();
  assert.deepEqual((await named('Longer call')).map((x: any) => [x.event, x.end]), [[e.event, '2027-01-05T04:30:00.000Z']]);
  // Editing keeps the guests.
  await ok('PATCH', `${P}/events/${e.event}`, { title: 'Quick call' });
  await sync();
  assert.equal(read(ME, g.id).attendees?.length, 2);
  remove(ME, g.id);
  await sync();
  assert.deepEqual(await named('Quick call'), []);
});

test('repeating events: one, the rest and all of them', async () => {
  const id = await add('Gym', timed('2026-12-01T07:00:00+05:30', '2026-12-01T08:00:00+05:30', { rule: 'FREQ=DAILY' }));
  await sync();
  await agree();
  await ok('PATCH', `${P}/events/${id}`, { origin: '2026-12-10T01:30:00Z', scope: 'one', ...timed('2026-12-10T09:00:00+05:30', '2026-12-10T10:00:00+05:30') });
  await ok('DELETE', `${P}/events/${id}?origin=2026-12-12T01:30:00Z&scope=one`);
  await settle();
  await agree();
  assert.equal((await named('Gym')).filter((e: any) => e.start.startsWith('2026-12-12')).length, 0);

  await ok('PATCH', `${P}/events/${id}`, { origin: '2026-12-20T01:30:00Z', scope: 'following', title: 'Swim', ...timed('2026-12-20T06:00:00+05:30', '2026-12-20T07:00:00+05:30') });
  await settle();
  await agree();
  assert.equal(inGoogle('Swim').length, 1);
  assert.match(inGoogle('Gym').find((e) => e.recurrence)!.recurrence![0], /UNTIL=20261219T/);

  // Another time for all: the one that was moved stays where it is, the deleted one stays deleted.
  await ok('PATCH', `${P}/events/${id}`, { origin: '2026-12-05T01:30:00Z', scope: 'all', ...timed('2026-12-05T08:00:00+05:30', '2026-12-05T09:00:00+05:30') });
  await settle();
  await agree();
  const gym = await named('Gym');
  assert.deepEqual([gym.length, gym.filter((e: any) => e.start === '2026-12-10T03:30:00.000Z').length], [18, 1]);

  const { undo } = await ok('DELETE', `${P}/events/${id}?origin=2026-12-15T02:30:00Z&scope=following`);
  await sync();
  await ok('POST', `${P}/undo`, { undo });
  await settle();
  await agree();
  assert.equal((await named('Gym')).length, 18);
});

test('both sides change the same event', async () => {
  const id = await add('Plan', timed('2027-01-08T10:00:00+05:30', '2027-01-08T11:00:00+05:30'));
  await sync();
  const [g] = inGoogle('Plan');
  // Different parts: both stay.
  patch(ME, g.id, { location: 'Office' });
  await ok('PATCH', `${P}/events/${id}`, { title: 'Big plan' });
  await sync();
  await agree();
  assert.deepEqual([read(ME, g.id).summary, read(ME, g.id).location], ['Big plan', 'Office']);
  // The same part: the later one stays.
  await ok('PATCH', `${P}/events/${id}`, { title: 'From PA' });
  await new Promise((r) => setTimeout(r, 15));
  patch(ME, g.id, { summary: 'From Google' });
  await sync();
  assert.equal((await named('From Google')).length, 1);
  patch(ME, g.id, { summary: 'From Google again' });
  await new Promise((r) => setTimeout(r, 15));
  await ok('PATCH', `${P}/events/${id}`, { title: 'From PA again' });
  await sync();
  await agree();
  assert.equal(read(ME, g.id).summary, 'From PA again');
});

test('a lost answer, a slow Google and a lost connection leave nothing twice and nothing behind', async () => {
  google.failures = [{ status: 0, reason: '', match: /^POST \/calendars/, after: true }];
  await add('Once', timed('2027-01-09T10:00:00+05:30', '2027-01-09T11:00:00+05:30'));
  assert.equal((await sync()).problem, 'offline');
  assert.equal((await sync()).problem, null);
  assert.equal(inGoogle('Once').length, 1);

  google.failures = [{ status: 403, reason: 'rateLimitExceeded' }, { status: 503, reason: 'backendError' }, { status: 429, reason: 'rateLimitExceeded' }];
  await add('Slow', timed('2027-01-09T12:00:00+05:30', '2027-01-09T13:00:00+05:30'));
  assert.equal((await sync()).problem, null);
  assert.equal(inGoogle('Slow').length, 1);

  google.offline = true;
  await add('In the train', timed('2027-01-09T14:00:00+05:30', '2027-01-09T15:00:00+05:30'));
  const s = await sync();
  assert.deepEqual([s.problem, s.waiting, s.connected], ['offline', 1, true]);
  google.offline = false;
  assert.equal((await sync()).waiting, 0);
  expirePasses();
  assert.equal((await sync()).problem, null, 'a new pass is fetched when the old one has run out');
  await agree();
});

test('a series that is deleted here and brought back has not missed what Google changed meanwhile', async () => {
  const run = gTimed('Run', '2026-12-08T07:00:00+05:30', '2026-12-08T08:00:00+05:30', { recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU'] });
  await sync();
  const [e] = await named('Run'), whole = `${P}/events/${e.event}?${new URLSearchParams({ scope: 'all', origin: e.origin })}`, { undo } = await ok('DELETE', whole);
  patch(ME, `${run.id}_20261215T013000Z`, { summary: 'Run (short)' });
  await sync();
  assert.deepEqual(await named('Run (short)'), []);
  await ok('POST', `${P}/undo`, { undo });
  await settle();
  assert.equal((await named('Run (short)')).length, 1);
  await agree();

  // Deleted for good: nothing of it comes back.
  await ok('DELETE', whole);
  patch(ME, `${run.id}_20261222T013000Z`, { summary: 'Run (long)' });
  await settle();
  assert.deepEqual([...await named('Run'), ...await named('Run (long)')], []);
  await agree();
});

test('a day is not mistaken for a time at midnight', async () => {
  const yoga = insert(ME, { summary: 'Yoga', start: { dateTime: '2026-12-07T00:00:00Z', timeZone: zone }, end: { dateTime: '2026-12-07T01:00:00Z', timeZone: zone }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] });
  await sync();
  const [, second] = await named('Yoga');
  await ok('DELETE', `${P}/events/${second.event}?${new URLSearchParams({ scope: 'one', origin: second.origin })}`);
  patch(ME, yoga.id, { start: { date: '2026-12-07', dateTime: null, timeZone: null }, end: { date: '2026-12-08', dateTime: null, timeZone: null } } as any);
  const s = await settle();
  assert.deepEqual([s.waiting, s.refused], [0, []]);
  await agree();
  assert.equal((await call('DELETE', `${P}/events/${second.event}?${new URLSearchParams({ scope: 'one', origin: second.origin })}`)).status, 404, 'the time it had is no longer part of the series');
  remove(ME, yoga.id);
  await settle();
});

test('when Google forgets how far PA was, everything is compared', async () => {
  const g = gTimed('Kept', '2027-01-11T10:00:00+05:30', '2027-01-11T11:00:00+05:30'), gone = gTimed('Gone', '2027-01-11T12:00:00+05:30', '2027-01-11T13:00:00+05:30');
  await sync();
  await add('Not sent yet', timed('2027-01-11T14:00:00+05:30', '2027-01-11T15:00:00+05:30'));
  google.calendars.get(ME)!.events.delete(gone.id);
  patch(ME, g.id, { summary: 'Kept and changed' });
  google.oldestToken = Infinity;
  await sync();
  google.oldestToken = 0;
  assert.deepEqual([(await named('Gone')).length, (await named('Kept and changed')).length, (await named('Not sent yet')).length], [0, 1, 1]);
  await sync();
  await agree();
});

test('events of other people, and changes Google does not take', async () => {
  const g = gTimed('Their party', '2027-01-12T19:00:00+05:30', '2027-01-12T22:00:00+05:30');
  google.calendars.get(ME)!.events.get(g.id)!.organizer = { self: false };
  await sync();
  const [e] = await named('Their party');
  assert.equal(e.google.locked, true);
  assert.equal((await call('PATCH', `${P}/events/${e.event}`, { title: 'My party' })).status, 403);
  await ok('PATCH', `${P}/events/${e.event}`, { color: 3 });
  await sync();
  assert.equal(read(ME, g.id).colorId, '3');

  const id = await add('Odd', timed('2027-01-13T19:00:00+05:30', '2027-01-13T22:00:00+05:30'));
  await sync();
  google.failures = [{ status: 400, reason: 'invalid', match: /^PATCH/ }];
  await ok('PATCH', `${P}/events/${id}`, { title: 'Odder' });
  await add('Fine', timed('2027-01-13T10:00:00+05:30', '2027-01-13T11:00:00+05:30'));
  const s = await sync();
  assert.deepEqual([s.problem, s.waiting, s.refused.map((r: any) => [r.event, r.title])], [null, 0, [[id, 'Odder']]]);
  assert.equal(inGoogle('Fine').length, 1, 'the others are not held up');
  assert.equal((await named('Odder'))[0].refused, 'Google answered: “invalid”');
  await ok('POST', `${P}/google/retry`, { event: id });
  assert.deepEqual((await sync()).refused, []);
  assert.equal(inGoogle('Odder').length, 1);

  google.failures = [{ status: 400, reason: 'invalid', match: /^PATCH/ }];
  await ok('PATCH', `${P}/events/${id}`, { title: 'Oddest' });
  await sync();
  await ok('POST', `${P}/google/revert`, { event: id });
  assert.deepEqual([(await named('Oddest')).length, (await named('Odder')).length, (await sync()).refused.length], [0, 1, 0]);
  await agree();
});

test('calendars can be left out and taken in, and keep a colour of your own', async () => {
  assert.deepEqual((await ok('GET', `${P}/google/calendars`)).map((c: any) => [c.name, c.sync]), [['Me', true], ['Family', true], ['Not ticked', false], ['Holidays', true]]);
  const family = await idOf('family@group');
  await ok('PATCH', `${P}/calendars/${family}`, { color: '#123456' });
  await sync();
  assert.equal((await q('select color from pl_calendar where id=$1', [family]))[0].color, '#123456');
  google.calendars.get('family@group')!.summary = 'Our family';
  await sync();
  assert.deepEqual((await q('select name, color from pl_calendar where id=$1', [family]))[0], { name: 'Our family', color: '#123456' });

  assert.equal((await call('DELETE', `${P}/calendars/${family}`)).status, 409);
  await ok('PATCH', `${P}/google/calendars`, { id: 'family@group', sync: false });
  await ok('PATCH', `${P}/google/calendars`, { id: 'off@group', sync: true });
  assert.deepEqual((await ok('GET', `${P}/meta`)).calendars.map((c: any) => c.name), ['Me', 'Not ticked', 'Holidays']);
  assert.equal(google.calendars.get('family@group')!.events.size > 0, true, 'nothing was deleted in Google');
  await ok('PATCH', `${P}/google/calendars`, { id: 'family@group', sync: true });
  await agree('family@group');
});

test('a calendar that is only in PA stays here, and can move to Google', async () => {
  const { id } = await ok('POST', `${P}/calendars`, { name: 'Private', color: '#111111' });
  const body = { calendar_id: id, title: 'Diary', ...timed('2027-01-14T10:00:00+05:30', '2027-01-14T11:00:00+05:30', { rule: 'FREQ=WEEKLY' }) };
  const event = (await ok('POST', `${P}/events`, body)).id;
  await ok('PATCH', `${P}/events/${event}`, { origin: '2027-01-21T04:30:00Z', scope: 'one', title: 'Diary, late' });
  const s = await sync();
  assert.deepEqual([s.waiting, inGoogle('Diary').length], [0, 0]);
  assert.deepEqual(await ok('POST', `${P}/calendars/${id}/move`, { to: await idOf(ME) }), { moved: 2 });
  await sync();
  await agree();
  assert.equal(inGoogle('Diary, late').length, 1);
  // And back: then it leaves Google.
  await ok('PATCH', `${P}/events/${event}`, { origin: '2027-01-14T04:30:00Z', scope: 'all', calendar_id: id });
  await settle();
  assert.deepEqual([inGoogle('Diary').length, inGoogle('Diary, late').length, (await named('Diary')).length], [0, 0, 2]);
  await agree();
});

test('an event that makes no sense does not hold up the others', async () => {
  const at = (h: string): [string, string] => [`2026-12-29T${h}:00:00+05:30`, `2026-12-29T${h}:30:00+05:30`], there = google.calendars.get(ME)!.events;
  const lost = gTimed('Without a time', ...at('06')), endless = gTimed('Impossible end', ...at('07'));
  const odd = gTimed('Zero\0 and half \ud83d', ...at('08'), { description: 'a\0b', attendees: [{ email: 'x@example.com', displayName: 'Half \udc00' }] });
  Object.assign(there.get(lost.id)!, { start: {}, end: {} });
  Object.assign(there.get(endless.id)!, { recurrence: ['RRULE:FREQ=DAILY;UNTIL=20269999', 'EXDATE;TZID=Nowhere Standard Time:20261229T090000', 'RDATE:soon'] });
  const last = gTimed('After them', ...at('09'));
  assert.equal((await sync()).problem, null);
  const day = (await events('2026-12-29', '2026-12-29')).filter((e: any) => /Without|Impossible|Zero|After/.test(e.title));
  assert.deepEqual(day.map((e: any) => [e.title, e.notes]), [['Impossible end', null], ['Zero and half \ufffd', 'ab'], ['After them', null]]);
  assert.equal(day[1].google.guests[0].name, 'Half \ufffd');

  // The same from the other side
  await add('Sent\0 from here', { ...timed('2026-12-29T10:00:00+05:30', '2026-12-29T10:30:00+05:30'), notes: 'half \udc00' });
  await settle();
  assert.equal(inGoogle('Sent from here')[0].description, 'half \ufffd');
  for (const g of [lost, endless, odd, last]) remove(ME, g.id);
  await sync();
  await agree();
});

test('one event that PA stumbles over is left out, in both directions', async (t) => {
  const said = t.mock.method(console, 'error', () => {}), there = google.calendars.get(ME)!.events, weekly = { recurrence: ['RRULE:FREQ=WEEKLY;COUNT=2'] };
  const choir = gTimed('Choir', '2026-12-29T11:00:00+05:30', '2026-12-29T12:00:00+05:30', weekly), changed = `${choir.id}_20270105T053000Z`;
  patch(ME, changed, { summary: 'Choir at Maya\'s' });
  const planned = there.get(changed)!.originalStartTime;
  there.get(changed)!.originalStartTime = {}; // Which day is this?
  const after = gTimed('After the choir', '2026-12-29T12:00:00+05:30', '2026-12-29T13:00:00+05:30');
  assert.equal((await sync()).problem, null);
  assert.deepEqual([(await named('Choir')).length, (await named('After the choir')).length, said.mock.callCount()], [2, 1, 1]);
  there.get(changed)!.originalStartTime = planned;
  remove(ME, choir.id); remove(ME, after.id);

  const id = await add('Rowing', { ...timed('2026-12-29T14:00:00+05:30', '2026-12-29T15:00:00+05:30'), rule: 'FREQ=WEEKLY;COUNT=2' });
  await ok('PATCH', `${P}/events/${id}`, { origin: '2027-01-05T08:30:00Z', scope: 'one', title: 'Rowing far' });
  await q(`update pl_event set origin='some day' where series_id=$1`, [id]);
  await add('After rowing', timed('2026-12-29T15:00:00+05:30', '2026-12-29T16:00:00+05:30'));
  const s = await sync();
  assert.deepEqual([s.problem, s.waiting, s.refused.map((r: any) => [r.event, r.message]), inGoogle('After rowing').length], [null, 0, [[id, 'PA could not send this change']], 1]);
  assert.deepEqual([(await sync()).problem, (await named('Rowing')).length], [null, 2]);
  await q('delete from pl_event where id=$1', [id]);
  remove(ME, inGoogle('Rowing')[0].id);
  await sync();
  await agree();
});

test('signing in again goes on where it stopped; another account is not mixed in', async () => {
  google.signedOut = true; expirePasses();
  assert.equal((await sync()).problem, 'signed_out');
  await add('While signed out', timed('2027-01-15T10:00:00+05:30', '2027-01-15T11:00:00+05:30'));
  google.signedOut = false;
  calendar('other@example.com');
  assert.match(await (await signIn('other@example.com')).text(), /PA works with someone@example\.com/);
  google.calendars.delete('other@example.com');
  await signIn(ME);
  const s = await sync();
  assert.deepEqual([s.problem, s.waiting, inGoogle('While signed out').length], [null, 0, 1]);
  await agree();
});

test('when Google has deleted the key, PA goes on with a new one', async () => {
  google.deletedKey = keyFile.installed.client_id; expirePasses();
  const lost = await sync();
  assert.deepEqual([lost.connected, lost.problem], [true, 'no_key']);
  await add('While the key was gone', timed('2027-01-16T10:00:00+05:30', '2027-01-16T11:00:00+05:30'));
  const made = await ok('PUT', `${P}/google/client`, { installed: { ...keyFile.installed, client_id: '5678-made-up.apps.googleusercontent.com' } });
  assert.deepEqual([made.connected, made.problem], [false, null]);
  await signIn(ME);
  const s = await sync();
  assert.deepEqual([s.connected, s.problem, s.waiting, inGoogle('While the key was gone').length], [true, null, 0, 1]);
  await agree();
  google.deletedKey = '';
});

test('disconnecting takes Google\'s events out of PA, or leaves a copy; Google keeps its own', async () => {
  const before = shown(ME, ...span).length, token = google.revoked.length;
  await ok('POST', `${P}/google/disconnect`, { keep: true });
  assert.equal(google.revoked.length, token + 1);
  const meta = await ok('GET', `${P}/meta`);
  assert.deepEqual([meta.google, meta.calendars.every((c: any) => c.writable && !c.google_id)], [null, true]);
  assert.ok((await events()).length > 0);
  assert.equal((await ok('GET', `${P}/google`)).connected, false);

  await signIn();
  await sync();
  await agree();
  await ok('POST', `${P}/google/disconnect`, { keep: false });
  assert.equal((await q('select count(*)::int n from pl_event where google_id is not null'))[0].n, 0);
  assert.equal(shown(ME, ...span).length, before);
});

test('it stops with the app and starts again with it', async () => {
  await ok('POST', '/apps/planner/disable');
  await ok('POST', '/apps/planner/enable');
  const pool = await userDb();
  await stopSync(pool); await stopSync(pool);
  startSync(pool);
});
