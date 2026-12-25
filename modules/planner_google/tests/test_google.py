"""PA and Google in step, whatever happens. These tests build on each other."""

import re
import time
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from ..sync import start, stop
from .conftest import ME, SPAN, timed, whole
from .google import KEY_FILE, ZONE, Failure


@pytest.fixture(scope='module')
def s(side):
    """Somebody with a few calendars and events in Google."""
    g = side.google
    g.calendar('family@group', summary='Family', backgroundColor='#D50000')
    g.calendar('en.days#holiday@group', summary='Holidays', accessRole='reader')
    g.calendar('off@group', summary='Not ticked', selected=False)
    there(side, 'Dentist', '2026-12-28T10:00', '2026-12-28T10:30', location='Clinic', colorId='4', description='Bring <b>papers</b><br>and &amp; the card')
    g.insert(ME, {'summary': 'Trip', 'start': {'date': '2026-12-30'}, 'end': {'date': '2027-01-02'}, 'transparency': 'transparent'})
    weekly = there(side, 'Class', '2026-12-07T18:00', '2026-12-07T19:00', recurrence=['RRULE:FREQ=WEEKLY;BYDAY=MO'])
    g.patch(ME, f'{weekly}_20261214T123000Z', {'summary': 'Class (long)', 'end': {'dateTime': '2026-12-14T20:00:00+05:30', 'timeZone': ZONE}})
    g.remove(ME, f'{weekly}_20261221T123000Z')
    g.insert('en.days#holiday@group', {'summary': 'New Year', 'start': {'date': '2027-01-01'}, 'end': {'date': '2027-01-02'}})
    g.insert('family@group', {'summary': 'Dinner', 'start': {'dateTime': '2026-12-31T20:00:00+05:30'}, 'end': {'dateTime': '2026-12-31T23:00:00+05:30'}})
    return side


@pytest.fixture(autouse=True)
def nothing_is_wrong(s):
    s.google.failures, s.google.offline = [], False


def there(s, title, start, end, **more) -> str:
    """Adds an event in Google."""
    return s.google.insert(ME, {'summary': title, 'start': {'dateTime': f'{start}:00+05:30', 'timeZone': ZONE}, 'end': {'dateTime': f'{end}:00+05:30', 'timeZone': ZONE}} | more)['id']


def at(start, end):
    return timed(f'{start}:00+05:30', f'{end}:00+05:30')


def visit(s, path):
    return httpx.get(s.pa.origin + path)


def test_connecting_the_key_file_the_sign_in_and_the_first_look(s):
    assert s.its('GET', '/status')['client'] is None
    assert s.its_call('POST', '/sign-in').status == 409
    assert 'Desktop app' in s.its_call('PUT', '/client', {'web': {}}).data['error']
    for wrong in ({'hello': 1}, [], 'x', {'installed': []}, {'installed': KEY_FILE['installed'] | {'client_id': 'https://evil.example'}}):
        assert s.its_call('PUT', '/client', wrong).status == 400
    assert s.its('PUT', '/client', KEY_FILE)['client'] == {'project': 'made-up'}
    assert 'not-a-real-secret' not in str(s.pa.rows('select * from pl_google'))  # nothing readable is kept in the database

    said = parse_qs(urlsplit(s.its('POST', '/sign-in')['url']).query)
    assert re.fullmatch(r'http://127\.0\.0\.1:\d+', said['redirect_uri'][0])
    assert visit(s, '/?state=made-up&code=x').status_code == 400
    assert 'Nothing was connected' in visit(s, f'/?state={said["state"][0]}&error=access_denied').text
    unkind = parse_qs(urlsplit(s.its('POST', '/sign-in')['url']).query)['state'][0]
    assert '<script>' not in visit(s, f'/?state={unkind}&error=<script>').text

    # A box that was not ticked
    scopes, s.google.scopes = s.google.scopes, s.google.scopes.split()[0]
    assert 'tick every box' in s.sign_in()
    assert s.its('GET', '/status')['connected'] is False
    s.google.scopes = scopes

    back = s.google.consent(s.its('POST', '/sign-in')['url'])
    assert 'is connected' in httpx.get(back).text
    assert httpx.get(back).status_code == 400  # an address works once
    status = s.sync()
    assert (status['connected'], status['email'], status['problem'], status['waiting'], status['refused']) == (True, ME, None, 0, [])

    meta = s.ok('GET', '/meta')
    assert [(c['name'], c['writable'], c['color'], c['reminders']) for c in meta['calendars']] == [
        ('Me', True, '#0b8043', [30]), ('Family', True, '#d50000', [30]), ('Holidays', False, '#0b8043', [30])]  # the unused calendar of PA made room
    assert meta['settings']['default_calendar'] == s.id_of(ME)

    dentist, = s.named('Dentist')
    assert (dentist['start'], dentist['location'], dentist['color'], dentist['notes'], dentist['reminders']) == (
        '2026-12-28T04:30:00.000Z', 'Clinic', 4, 'Bring papers\nand & the card', None)
    assert [(e['start'], e['end'], e['busy']) for e in s.named('Trip')] == [('2026-12-30', '2027-01-01', False)]
    assert [e['start'][:10] for e in s.named('Class')] == ['2026-12-07', '2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']
    assert s.named('Class (long)')[0]['origin'] == '2026-12-14T12:30:00Z'
    for calendar in (ME, 'family@group', 'en.days#holiday@group'):
        s.agree(calendar)


def test_what_is_added_changed_and_deleted_in_pa_goes_to_google(s):
    id = s.add('Lunch', at('2026-12-26T13:00', '2026-12-26T14:00'), notes='At noon', color=7, reminders=[5, 60])
    s.sync()
    g, = s.in_google('Lunch')
    assert (g['start'], g['description'], g['colorId']) == ({'dateTime': '2026-12-26T13:00:00+05:30', 'timeZone': ZONE}, 'At noon', '7')
    assert g['reminders'] == {'useDefault': False, 'overrides': [{'method': 'popup', 'minutes': 5}, {'method': 'popup', 'minutes': 60}]}

    s.ok('PATCH', f'/events/{id}', {'title': 'Late lunch', 'notes': None, 'color': None, 'reminders': None, 'when': whole('2026-12-26', '2026-12-27')})
    s.sync()
    now = s.google.read(ME, g['id'])
    assert (now['summary'], now.get('description'), now.get('colorId'), now['reminders']) == ('Late lunch', None, None, {'useDefault': True})
    assert (now['start'], now['end']) == ({'date': '2026-12-26'}, {'date': '2026-12-28'})

    s.ok('PATCH', f'/events/{id}', {'calendar_id': s.id_of('family@group')})
    s.sync()
    assert s.in_google('Late lunch') == []
    assert s.in_google('Late lunch', 'family@group')[0]['id'] == g['id']

    # Google hears of a deletion only when it can no longer be undone.
    gone = s.ok('DELETE', f'/events/{id}')
    s.sync()
    assert len(s.in_google('Late lunch', 'family@group')) == 1
    s.ok('POST', '/undo', gone)
    s.settle()
    assert len(s.in_google('Late lunch', 'family@group')) == 1
    s.ok('DELETE', f'/events/{id}')
    s.settle()
    assert s.in_google('Late lunch', 'family@group') == []
    assert s.pa.rows('select 1 from pl_event where id=$1', id) == []  # and then it is gone for good
    assert s.google.mails == []  # nobody is mailed


def test_what_is_added_changed_and_deleted_in_google_comes_to_pa(s):
    g = there(s, 'Call', '2027-01-05T09:00', '2027-01-05T09:30', hangoutLink='https://meet.example.com/abc', attendees=[
        {'email': ME, 'self': True, 'responseStatus': 'accepted'}, {'email': 'b@example.com', 'displayName': 'B', 'responseStatus': 'needsAction'}])
    s.sync()
    e, = s.named('Call')
    assert (e['call'], e['google']['answer'], len(e['google']['guests']), 'locked' in e['google']) == ('https://meet.example.com/abc', 'accepted', 2, False)
    s.google.patch(ME, g, {'summary': 'Longer call', 'end': {'dateTime': '2027-01-05T10:00:00+05:30'}})
    s.sync()
    assert [(x['event'], x['end']) for x in s.named('Longer call')] == [(e['event'], '2027-01-05T04:30:00.000Z')]
    s.ok('PATCH', f'/events/{e["event"]}', {'title': 'Quick call'})  # editing keeps the guests
    s.sync()
    assert len(s.google.read(ME, g)['attendees']) == 2
    s.google.remove(ME, g)
    s.sync()
    assert s.named('Quick call') == []


def test_repeating_events_one_the_rest_and_all_of_them(s):
    id = s.add('Gym', at('2026-12-01T07:00', '2026-12-01T08:00'), rule='FREQ=DAILY')
    s.sync()
    s.agree()
    s.ok('PATCH', f'/events/{id}', {'origin': '2026-12-10T01:30:00Z', 'scope': 'one', 'when': at('2026-12-10T09:00', '2026-12-10T10:00')})
    s.ok('DELETE', f'/events/{id}?origin=2026-12-12T01:30:00Z&scope=one')
    s.settle()
    s.agree()
    assert not [e for e in s.named('Gym') if e['start'].startswith('2026-12-12')]

    s.ok('PATCH', f'/events/{id}', {'origin': '2026-12-20T01:30:00Z', 'scope': 'following', 'title': 'Swim', 'when': at('2026-12-20T06:00', '2026-12-20T07:00')})
    s.settle()
    s.agree()
    assert len(s.in_google('Swim')) == 1
    assert 'UNTIL=20261219T' in next(e for e in s.in_google('Gym') if 'recurrence' in e)['recurrence'][0]

    # Another time for all: the one that was moved stays where it is, the deleted one stays deleted.
    s.ok('PATCH', f'/events/{id}', {'origin': '2026-12-05T01:30:00Z', 'scope': 'all', 'when': at('2026-12-05T08:00', '2026-12-05T09:00')})
    s.settle()
    s.agree()
    gym = s.named('Gym')
    assert (len(gym), sum(e['start'] == '2026-12-10T03:30:00.000Z' for e in gym)) == (18, 1)

    gone = s.ok('DELETE', f'/events/{id}?origin=2026-12-15T02:30:00Z&scope=following')
    s.sync()
    s.ok('POST', '/undo', gone)
    s.settle()
    s.agree()
    assert len(s.named('Gym')) == 18


def test_both_sides_change_the_same_event(s):
    id = s.add('Plan', at('2027-01-08T10:00', '2027-01-08T11:00'))
    s.sync()
    g = s.in_google('Plan')[0]['id']
    # Different parts: both stay.
    s.google.patch(ME, g, {'location': 'Office'})
    s.ok('PATCH', f'/events/{id}', {'title': 'Big plan'})
    s.sync()
    s.agree()
    assert (s.google.read(ME, g)['summary'], s.google.read(ME, g)['location']) == ('Big plan', 'Office')
    # The same part: the later one stays.
    s.ok('PATCH', f'/events/{id}', {'title': 'From PA'})
    time.sleep(0.015)
    s.google.patch(ME, g, {'summary': 'From Google'})
    s.sync()
    assert len(s.named('From Google')) == 1
    s.google.patch(ME, g, {'summary': 'From Google again'})
    time.sleep(0.015)
    s.ok('PATCH', f'/events/{id}', {'title': 'From PA again'})
    s.sync()
    s.agree()
    assert s.google.read(ME, g)['summary'] == 'From PA again'


def test_a_lost_answer_a_slow_google_and_a_lost_connection_leave_nothing_twice_and_nothing_behind(s):
    s.google.failures = [Failure(match='^POST /calendars', after=True)]
    s.add('Once', at('2027-01-09T10:00', '2027-01-09T11:00'))
    assert s.sync()['problem'] == 'offline'
    assert s.sync()['problem'] is None
    assert len(s.in_google('Once')) == 1

    s.google.failures = [Failure(403, 'rateLimitExceeded'), Failure(503, 'backendError'), Failure(429, 'rateLimitExceeded')]
    s.add('Slow', at('2027-01-09T12:00', '2027-01-09T13:00'))
    assert s.sync()['problem'] is None
    assert len(s.in_google('Slow')) == 1

    s.google.offline = True
    s.add('In the train', at('2027-01-09T14:00', '2027-01-09T15:00'))
    status = s.sync()
    assert (status['problem'], status['waiting'], status['connected']) == ('offline', 1, True)
    s.google.offline = False
    assert s.sync()['waiting'] == 0
    s.google.expire_passes()
    assert s.sync()['problem'] is None  # a new pass is fetched when the old one has run out
    s.agree()


def test_a_series_that_is_deleted_here_and_brought_back_has_not_missed_what_google_changed(s):
    run = there(s, 'Run', '2026-12-08T07:00', '2026-12-08T08:00', recurrence=['RRULE:FREQ=WEEKLY;BYDAY=TU'])
    s.sync()
    e = s.named('Run')[0]
    whole_series = f'/events/{e["event"]}?scope=all&origin={e["origin"]}'
    gone = s.ok('DELETE', whole_series)
    s.google.patch(ME, f'{run}_20261215T013000Z', {'summary': 'Run (short)'})
    s.sync()
    assert s.named('Run (short)') == []
    s.ok('POST', '/undo', gone)
    s.settle()
    assert len(s.named('Run (short)')) == 1
    s.agree()

    # Deleted for good: nothing of it comes back.
    s.ok('DELETE', whole_series)
    s.google.patch(ME, f'{run}_20261222T013000Z', {'summary': 'Run (long)'})
    s.settle()
    assert s.named('Run') + s.named('Run (long)') == []
    s.agree()


def test_a_day_is_not_mistaken_for_a_time_at_midnight(s):
    yoga = s.google.insert(ME, {'summary': 'Yoga', 'start': {'dateTime': '2026-12-07T00:00:00Z', 'timeZone': ZONE}, 'end': {'dateTime': '2026-12-07T01:00:00Z', 'timeZone': ZONE},
                                'recurrence': ['RRULE:FREQ=WEEKLY;BYDAY=MO']})['id']
    s.sync()
    second = s.named('Yoga')[1]
    this_one = f'/events/{second["event"]}?scope=one&origin={second["origin"]}'
    s.ok('DELETE', this_one)
    s.google.patch(ME, yoga, {'start': {'date': '2026-12-07', 'dateTime': None, 'timeZone': None}, 'end': {'date': '2026-12-08', 'dateTime': None, 'timeZone': None}})
    status = s.settle()
    assert (status['waiting'], status['refused']) == (0, [])
    s.agree()
    assert s.call('DELETE', this_one).status == 404  # the time it had is no longer part of the series
    s.google.remove(ME, yoga)
    s.settle()


def test_when_google_forgets_how_far_pa_was_everything_is_compared(s):
    kept, gone = there(s, 'Kept', '2027-01-11T10:00', '2027-01-11T11:00'), there(s, 'Gone', '2027-01-11T12:00', '2027-01-11T13:00')
    s.sync()
    s.add('Not sent yet', at('2027-01-11T14:00', '2027-01-11T15:00'))
    with s.google:
        del s.google.events[ME][gone]
        s.google.patch(ME, kept, {'summary': 'Kept and changed'})
        s.google.oldest_token = float('inf')
    s.sync()
    s.google.oldest_token = 0
    assert (len(s.named('Gone')), len(s.named('Kept and changed')), len(s.named('Not sent yet'))) == (0, 1, 1)
    s.sync()
    s.agree()


def test_events_of_other_people_and_changes_google_does_not_take(s):
    g = there(s, 'Their party', '2027-01-12T19:00', '2027-01-12T22:00')
    s.google.events[ME][g]['organizer'] = {'self': False}
    s.sync()
    e, = s.named('Their party')
    assert e['google']['locked'] is True
    assert s.call('PATCH', f'/events/{e["event"]}', {'title': 'My party'}).status == 403
    s.ok('PATCH', f'/events/{e["event"]}', {'color': 3})
    s.sync()
    assert s.google.read(ME, g)['colorId'] == '3'

    id = s.add('Odd', at('2027-01-13T19:00', '2027-01-13T22:00'))
    s.sync()
    s.google.failures = [Failure(400, 'invalid', '^PATCH')]
    s.ok('PATCH', f'/events/{id}', {'title': 'Odder'})
    s.add('Fine', at('2027-01-13T10:00', '2027-01-13T11:00'))
    status = s.sync()
    assert (status['problem'], status['waiting'], [(r['event'], r['title']) for r in status['refused']]) == (None, 0, [(id, 'Odder')])
    assert len(s.in_google('Fine')) == 1  # the others are not held up
    assert s.named('Odder')[0]['refused'] == 'Google answered: “invalid”'
    s.its('POST', '/retry', {'event': id})
    assert s.sync()['refused'] == []
    assert len(s.in_google('Odder')) == 1

    s.google.failures = [Failure(400, 'invalid', '^PATCH')]
    s.ok('PATCH', f'/events/{id}', {'title': 'Oddest'})
    s.sync()
    s.its('POST', '/revert', {'event': id})
    assert (len(s.named('Oddest')), len(s.named('Odder')), s.sync()['refused']) == (0, 1, [])
    assert s.its_call('POST', '/revert', {'event': id}).status == 404
    s.agree()


def test_calendars_can_be_left_out_and_taken_in_and_keep_a_colour_of_your_own(s):
    assert [(c['name'], c['sync']) for c in s.its('GET', '/calendars')] == [('Me', True), ('Family', True), ('Not ticked', False), ('Holidays', True)]
    family = s.id_of('family@group')

    def own():
        return s.pa.rows('select name, color from pl_calendar where id=$1', family)[0]
    s.ok('PATCH', f'/calendars/{family}', {'color': '#123456'})
    s.sync()
    assert own()['color'] == '#123456'
    s.google.calendars['family@group']['summary'] = 'Our family'
    s.sync()
    assert own() == {'name': 'Our family', 'color': '#123456'}

    assert s.call('DELETE', f'/calendars/{family}').status == 409
    s.its('PATCH', '/calendars', {'id': 'family@group', 'sync': False})
    s.its('PATCH', '/calendars', {'id': 'off@group', 'sync': True})
    assert [c['name'] for c in s.ok('GET', '/meta')['calendars']] == ['Me', 'Not ticked', 'Holidays']
    assert s.google.events['family@group']  # nothing was deleted in Google
    s.its('PATCH', '/calendars', {'id': 'family@group', 'sync': True})
    s.agree('family@group')


def test_a_calendar_that_is_only_in_pa_stays_here_and_can_move_to_google(s):
    private = s.ok('POST', '/calendars', {'name': 'Private', 'color': '#111111'})['id']
    diary = s.ok('POST', '/events', {'calendar_id': private, 'title': 'Diary', 'when': at('2027-01-14T10:00', '2027-01-14T11:00'), 'rule': 'FREQ=WEEKLY'})['id']
    s.ok('PATCH', f'/events/{diary}', {'origin': '2027-01-21T04:30:00Z', 'scope': 'one', 'title': 'Diary, late'})
    assert (s.sync()['waiting'], s.in_google('Diary')) == (0, [])
    assert s.ok('POST', f'/calendars/{private}/move', {'to': s.id_of(ME)}) == {'moved': 2}
    s.sync()
    s.agree()
    assert len(s.in_google('Diary, late')) == 1
    # And back: then it leaves Google.
    s.ok('PATCH', f'/events/{diary}', {'origin': '2027-01-14T04:30:00Z', 'scope': 'all', 'calendar_id': private})
    s.settle()
    assert (s.in_google('Diary'), s.in_google('Diary, late'), len(s.named('Diary'))) == ([], [], 2)
    s.agree()


def test_an_event_that_makes_no_sense_does_not_hold_up_the_others(s):
    def add(title, hour, **more):
        return there(s, title, f'2026-12-29T{hour}:00', f'2026-12-29T{hour}:30', **more)
    lost, endless, old, far = add('Without a time', '06'), add('Impossible end', '07'), add('Old', '06'), add('Far', '06')
    odd = add('Zero\0 and half \ud83d', '08', description='a\0b', attendees=[{'email': 'x@example.com', 'displayName': 'Half \udc00'}])
    events = s.google.events[ME]
    events[lost] |= {'start': {}, 'end': {}}
    events[endless] |= {'recurrence': ['RRULE:FREQ=DAILY;UNTIL=20269999', 'EXDATE;TZID=Nowhere Standard Time:20261229T090000', 'RDATE:soon']}
    events[old] |= {'start': {'date': '0001-01-01'}, 'end': {'date': '0001-01-02'}}
    events[far] |= {'start': {'dateTime': '9999-12-31T23:30:00-05:00'}, 'end': {'dateTime': '9999-12-31T23:59:00-05:00'}}
    last = add('After them', '09')
    assert s.sync()['problem'] is None
    zero, after, impossible = (next(e for e in s.events('2026-12-29', '2026-12-29') if e['title'].startswith(t)) for t in ('Zero', 'After them', 'Impossible end'))
    assert (zero['title'], zero['notes'], zero['google']['guests'][0]['name']) == ('Zero and half \ufffd', 'ab', 'Half \ufffd')
    assert (after['notes'], impossible['notes']) == (None, None)
    assert not [e for e in s.events() if e['title'] in ('Without a time', 'Old', 'Far')]

    # The same from the other side
    s.add('Sent\0 from here', at('2026-12-29T10:00', '2026-12-29T10:30'), notes='half \udc00')
    s.settle()
    assert s.in_google('Sent from here')[0]['description'] == 'half \ufffd'
    for g in (lost, endless, old, far, odd, last):
        s.google.remove(ME, g)
    s.sync()
    s.agree()


def test_one_event_that_pa_stumbles_over_is_left_out_in_both_directions(s, caplog):
    choir = there(s, 'Choir', '2026-12-29T11:00', '2026-12-29T12:00', recurrence=['RRULE:FREQ=WEEKLY;COUNT=2'])
    changed = f'{choir}_20270105T053000Z'
    s.google.patch(ME, changed, {'summary': "Choir at Maya's"})
    planned, s.google.events[ME][changed]['originalStartTime'] = s.google.events[ME][changed]['originalStartTime'], {}  # Which day is this?
    after = there(s, 'After the choir', '2026-12-29T12:00', '2026-12-29T13:00')
    assert s.sync()['problem'] is None
    assert (len(s.named('Choir')), len(s.named('After the choir'))) == (2, 1)
    assert [r.message for r in caplog.records] == [f'left out event {changed}']
    s.google.events[ME][changed]['originalStartTime'] = planned
    s.google.remove(ME, choir)
    s.google.remove(ME, after)

    id = s.add('Rowing', at('2026-12-29T14:00', '2026-12-29T15:00'), rule='FREQ=WEEKLY;COUNT=2')
    s.ok('PATCH', f'/events/{id}', {'origin': '2027-01-05T08:30:00Z', 'scope': 'one', 'title': 'Rowing far'})
    s.pa.rows("update pl_event set origin='some day' where series_id=$1", id)
    s.add('After rowing', at('2026-12-29T15:00', '2026-12-29T16:00'))
    status = s.sync()
    assert (status['problem'], status['waiting'], [(r['event'], r['message']) for r in status['refused']]) == (None, 0, [(id, 'PA could not send this change')])
    assert len(s.in_google('After rowing')) == 1
    assert (s.sync()['problem'], len(s.named('Rowing'))) == (None, 2)
    s.pa.rows('delete from pl_event where id=$1', id)
    s.google.remove(ME, s.in_google('Rowing')[0]['id'])
    s.sync()
    s.agree()


def test_signing_in_again_goes_on_where_it_stopped_another_account_is_not_mixed_in(s):
    s.google.signed_out = True
    s.google.expire_passes()
    assert s.sync()['problem'] == 'signed_out'
    s.add('While signed out', at('2027-01-15T10:00', '2027-01-15T11:00'))
    s.google.signed_out = False
    s.google.calendar('other@example.com')
    assert 'PA works with someone@example.com' in s.sign_in('other@example.com')
    del s.google.calendars['other@example.com'], s.google.events['other@example.com']
    s.sign_in(ME)
    status = s.sync()
    assert (status['problem'], status['waiting'], len(s.in_google('While signed out'))) == (None, 0, 1)
    s.agree()


def test_when_google_has_deleted_the_key_pa_goes_on_with_a_new_one(s):
    s.google.deleted_key = KEY_FILE['installed']['client_id']
    s.google.expire_passes()
    lost = s.sync()
    assert (lost['connected'], lost['problem']) == (True, 'no_key')
    s.add('While the key was gone', at('2027-01-16T10:00', '2027-01-16T11:00'))
    made = s.its('PUT', '/client', {'installed': KEY_FILE['installed'] | {'client_id': '5678-made-up.apps.googleusercontent.com'}})
    assert (made['connected'], made['problem']) == (False, None)
    s.sign_in(ME)
    status = s.sync()
    assert (status['connected'], status['problem'], status['waiting'], len(s.in_google('While the key was gone'))) == (True, None, 0, 1)
    s.agree()
    s.google.deleted_key = ''


def test_while_the_connection_is_turned_off_changes_wait(s):
    s.pa.ok('POST', '/apps/planner-google/disable')
    assert s.its_call('GET', '/status').status == 403
    s.add('While it was off', at('2027-01-17T10:00', '2027-01-17T11:00'))
    assert len(s.named('While it was off')) == 1
    s.pa.ok('POST', '/apps/planner-google/enable')
    assert (s.sync()['waiting'], len(s.in_google('While it was off'))) == (0, 1)
    s.agree()


def test_disconnecting_takes_googles_events_out_of_pa_or_leaves_a_copy_google_keeps_its_own(s):
    before, revoked = len(s.there()), len(s.google.revoked)
    s.its('POST', '/disconnect', {'keep': True})
    assert len(s.google.revoked) == revoked + 1
    assert all(c['writable'] and not c['google_id'] for c in s.ok('GET', '/meta')['calendars'])
    assert s.events()
    assert s.its('GET', '/status')['connected'] is False

    s.sign_in()
    s.sync()
    s.agree()
    s.its('POST', '/disconnect', {'keep': False})
    assert s.pa.rows('select 1 from pl_event where google_id is not null') == []
    assert len(s.google.shown(ME, *SPAN)) == before


def test_it_stops_with_the_app_and_starts_again_with_it(s):
    def is_on():
        return next(a['enabled'] for a in s.pa.ok('GET', '/me')['connections'] if a['id'] == 'planner-google')
    s.pa.ok('POST', '/apps/planner/disable')
    assert not is_on()
    s.pa.ok('POST', '/apps/planner/enable')
    assert is_on()
    for again in (stop, stop, start, start):
        s.pa.run(again(s.pa.db))
    assert s.its('GET', '/status')['connected'] is False
