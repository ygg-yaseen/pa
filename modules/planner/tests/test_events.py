"""Calendars and events."""

import re
from datetime import UTC, datetime, timedelta
from itertools import product
from urllib.parse import quote

import pytest

from tests.harness import words

from .conftest import timed, whole


def short(items):
    return [f'{i["title"]} {i["start"].replace(":00.000Z", "Z")}' for i in items]


def test_a_new_planner_has_one_calendar_and_sensible_settings(planner):
    meta = planner.ok('GET', '/meta')
    assert len(meta['calendars']) == 1
    assert meta['settings']['default_calendar'] == planner.calendar
    planner.ok('PATCH', '/settings', {'week_start': 1, 'clock': '24'})
    assert planner.ok('GET', '/meta')['settings']['week_start'] == 1
    assert words(planner.call('PATCH', '/settings', {'day_start': '19:00'})) == 'The day must end after it starts'
    assert planner.call('PATCH', '/settings', {'week_start': None}).status == 400
    assert words(planner.call('DELETE', f'/calendars/{planner.calendar}')) == 'Keep at least one calendar'


def test_single_events_add_find_change_delete_and_undo(clean):
    p = clean
    late = p.add('Dinner', timed('2026-12-25T20:00:00+05:30', '2026-12-26T00:30:00+05:30'), location='Kochi')
    p.add('Holiday', whole('2026-12-25', '2026-12-27'))
    assert short(p.list('2026-12-25', '2026-12-25')) == ['Holiday 2026-12-25', 'Dinner 2026-12-25T14:30Z']
    assert short(p.list('2026-12-26', '2026-12-26')) == ['Holiday 2026-12-25', 'Dinner 2026-12-25T14:30Z']  # it runs past midnight
    assert short(p.list('2026-12-27', '2026-12-27')) == ['Holiday 2026-12-25']
    assert p.list('2026-12-28', '2026-12-28') == []
    assert p.list('2026-12-27', '2026-12-27')[0]['end'] == '2026-12-27'

    moved = p.ok('PATCH', f'/events/{late["id"]}', {'title': 'Late dinner', 'when': timed('2026-12-28T20:00:00+05:30', '2026-12-28T21:00:00+05:30')})
    now = p.list('2026-12-28', '2026-12-28')[0]
    assert (now['title'], now['location'], now['start']) == ('Late dinner', 'Kochi', '2026-12-28T14:30:00.000Z')
    p.ok('POST', '/undo', {'undo': moved['undo']})
    assert p.list('2026-12-28', '2026-12-28') == []
    assert p.call('POST', '/undo', {'undo': moved['undo']}).status == 410

    gone = p.ok('DELETE', f'/events/{late["id"]}')
    assert len(p.list('2026-12-25', '2026-12-25')) == 1
    assert p.call('PATCH', f'/events/{late["id"]}', {'title': 'x'}).status == 404
    p.ok('POST', '/undo', gone)
    assert len(p.list('2026-12-25', '2026-12-25')) == 2
    # too late to undo once somebody has changed it again
    first = p.ok('PATCH', f'/events/{late["id"]}', {'title': 'A'})
    p.ok('PATCH', f'/events/{late["id"]}', {'title': 'B'})
    assert p.call('POST', '/undo', first).status == 409


@pytest.mark.parametrize(('wrong', 'status', 'said'), [
    ({'when': whole('2026-12-25', '2026-12-24')}, 400, 'The end must be after the start'),
    ({'when': timed('2026-12-25T10:00:00Z', '2026-12-25T09:00:00Z')}, 400, 'The end must be after the start'),
    ({'when': timed('2026-12-25T10:00:00', '2026-12-25T11:00:00')}, 400, 'Enter a valid date and time'),  # where?
    ({'when': whole('2026-02-30')}, 400, 'Enter a valid date and time'),
    ({'when': whole('9999-12-31')}, 400, 'Enter a valid date and time'),
    ({'when': whole('2026-12-25', '2028-12-25')}, 400, 'An event can last a year at most'),
    ({'when': whole('2026-12-25') | {'time_zone': 'Mars/Base'}}, 400, 'Unknown time zone'),
    ({'when': whole('2026-12-25') | {'time_zone': '../../../etc/passwd'}}, 400, 'Unknown time zone'),
    ({'rule': 'FREQ=HOURLY'}, 400, 'PA cannot follow this repeat'),
    ({'calendar_id': 999}, 404, 'That calendar no longer exists'),
    ({'title': 'x' * 501}, 400, 'That title is too long'),
    ({'reminders': [1, 2, 3, 4, 5, 6]}, 400, 'Five reminders at most'),
    ({'colour': 'red'}, 400, None),
])
def test_wrong_events_are_refused(planner, wrong, status, said):
    r = planner.call('POST', '/events', {'calendar_id': planner.calendar, 'title': 'x', 'when': whole('2026-12-25')} | wrong)
    assert r.status == status
    assert said is None or words(r) == said


def test_too_long_a_time_at_once(planner):
    assert planner.call('GET', '/events?from=2026-01-01&to=2028-01-01&zone=UTC').status == 400
    assert planner.call('GET', '/events?from=2026-01-01&to=2026-01-01&zone=Nowhere').status == 400


def test_a_repeating_event_keeps_its_time_on_the_clock_when_clocks_change(clean):
    clean.add('Call', timed('2027-03-01T14:00:00Z', '2027-03-01T15:00:00Z', 'America/New_York'), rule='FREQ=WEEKLY')  # 9:00 in New York
    assert short(clean.list('2027-03-01', '2027-03-31')) == [
        'Call 2027-03-01T14:00Z', 'Call 2027-03-08T14:00Z', 'Call 2027-03-15T13:00Z', 'Call 2027-03-22T13:00Z', 'Call 2027-03-29T13:00Z']


# Wednesdays from 2 December 2026, 10:00 to 11:00 in India (04:30 UTC)

PLAIN = ['Yoga 2026-12-02T04:30Z', 'Yoga 2026-12-09T04:30Z', 'Yoga 2026-12-16T04:30Z', 'Yoga 2026-12-23T04:30Z', 'Yoga 2026-12-30T04:30Z',
         'Yoga 2027-01-06T04:30Z', 'Yoga 2027-01-13T04:30Z']


class Wednesdays:
    def __init__(self, planner):
        self.planner = planner

    def begin(self, rule='FREQ=WEEKLY;BYDAY=WE'):
        self.planner.clear()
        self.id = self.planner.add('Yoga', timed('2026-12-02T10:00:00+05:30', '2026-12-02T11:00:00+05:30'), rule=rule)['id']
        return self

    def items(self):
        return self.planner.list('2026-12-01', '2027-01-15')

    def all(self):
        return short(self.items())

    def change(self, scope, origin, **what):
        return self.planner.call('PATCH', f'/events/{self.id}', {'scope': scope, 'origin': origin} | what)

    def drop(self, scope, origin):
        return self.planner.ok('DELETE', f'/events/{self.id}?scope={scope}&origin={origin}')

    def undo(self, done):
        self.planner.ok('POST', '/undo', done.data)


@pytest.fixture
def yoga(planner):
    return Wednesdays(planner).begin()


def but(**changes):
    """The plain series, with some of them changed: _2 is the third one, None takes it out."""
    return [now for n, p in enumerate(PLAIN) if (now := changes.get(f'_{n}', p))]


def test_changing_one_occurrence_leaves_the_others_alone(yoga):
    assert yoga.all() == PLAIN
    a = yoga.change('one', '2026-12-16T04:30:00Z', title='Long yoga', when=timed('2026-12-17T09:00:00+05:30', '2026-12-17T11:00:00+05:30'))
    assert yoga.all() == but(_2='Long yoga 2026-12-17T03:30Z')
    item = yoga.planner.list('2026-12-17', '2026-12-17')[0]
    assert (item['event'], item['origin'], item['changed'], item['repeats']) == (yoga.id, '2026-12-16T04:30:00Z', True, True)
    yoga.drop('one', '2026-12-23T04:30:00Z')
    assert yoga.all() == but(_2='Long yoga 2026-12-17T03:30Z', _3=None)
    assert yoga.change('one', '2026-12-23T04:30:00Z', title='x').status == 404
    assert yoga.change('one', '2026-12-24T04:30:00Z', title='x').status == 404
    assert yoga.change('one', '2026-99-99', title='x').status == 400
    assert yoga.planner.call('POST', '/undo', a.data).status == 409
    # an occurrence moved far away is found there, even after the series has ended
    yoga.drop('following', '2026-12-30T04:30:00Z')
    yoga.change('one', '2026-12-09T04:30:00Z', when=timed('2027-06-01T10:00:00+05:30', '2027-06-01T11:00:00+05:30'))
    assert short(yoga.planner.list('2027-06-01', '2027-06-01')) == ['Yoga 2027-06-01T04:30Z']


@pytest.mark.parametrize(('rule', 'last'), [('FREQ=WEEKLY;BYDAY=WE', 7), ('FREQ=WEEKLY;BYDAY=WE;COUNT=6', 6), ('FREQ=WEEKLY;BYDAY=WE;UNTIL=20270106', 6)])
def test_this_and_the_following_the_series_splits_and_later_changes_move_along(yoga, rule, last):
    yoga.begin(rule)
    assert yoga.all() == PLAIN[:last]
    yoga.change('one', '2026-12-30T04:30:00Z', location='Beach')
    yoga.drop('one', '2027-01-06T04:30:00Z')
    kept = [x for x in PLAIN[:last] if '2027-01-06' not in x]
    assert yoga.all() == kept
    done = yoga.change('following', '2026-12-16T04:30:00Z', title='Gym')
    assert yoga.all() == [x if n < 2 else x.replace('Yoga', 'Gym') for n, x in enumerate(kept)]
    assert len({i['event'] for i in yoga.items()}) == 2
    assert next(i for i in yoga.items() if i['start'].startswith('2026-12-30'))['location'] == 'Beach'
    yoga.undo(done)
    assert yoga.all() == kept
    assert len({i['event'] for i in yoga.items()}) == 1


def test_all_of_them_days_times_and_earlier_changes_follow(yoga):
    asha = but(_1=None, _3='Yoga with Asha 2026-12-23T04:30Z')
    yoga.drop('one', '2026-12-09T04:30:00Z')
    yoga.change('one', '2026-12-23T04:30:00Z', title='Yoga with Asha')
    # Wednesday 16 at 10:00 becomes Thursday 17 at 18:00
    done = yoga.change('all', '2026-12-16T04:30:00Z', location='Studio', when=timed('2026-12-17T18:00:00+05:30', '2026-12-17T19:30:00+05:30'))
    assert yoga.all() == ['Yoga 2026-12-03T12:30Z', 'Yoga 2026-12-17T12:30Z', 'Yoga with Asha 2026-12-24T12:30Z', 'Yoga 2026-12-31T12:30Z',
                          'Yoga 2027-01-07T12:30Z', 'Yoga 2027-01-14T12:30Z']
    assert all((i['location'], i['rule']) == ('Studio', 'FREQ=WEEKLY;BYDAY=TH') for i in yoga.items())
    yoga.undo(done)
    assert yoga.all() == asha

    # to an all-day event and back
    yoga.change('all', '2026-12-16T04:30:00Z', when=whole('2026-12-16'))
    assert yoga.all()[:3] == ['Yoga 2026-12-02', 'Yoga 2026-12-16', 'Yoga with Asha 2026-12-23']
    yoga.change('all', '2026-12-16', when=timed('2026-12-16T10:00:00+05:30', '2026-12-16T11:00:00+05:30'))
    assert yoga.all() == asha

    # another repeat, then none
    yoga.change('all', '2026-12-16T04:30:00Z', rule='FREQ=MONTHLY;COUNT=2')
    assert yoga.all() == ['Yoga 2026-12-02T04:30Z', 'Yoga 2027-01-02T04:30Z']
    yoga.change('all', '2027-01-02T04:30:00Z', rule=None)
    assert yoga.all() == ['Yoga 2027-01-02T04:30Z']


def test_all_of_them_from_an_occurrence_that_is_unlike_the_others(yoga):
    # One of them lasts all day. Moving that one, and all with it, leaves the others on their hour.
    yoga.change('one', '2026-12-16T04:30:00Z', when=whole('2026-12-16'))
    yoga.change('all', '2026-12-16T04:30:00Z', when=whole('2026-12-17'))
    assert yoga.all()[:4] == ['Yoga 2026-12-03T04:30Z', 'Yoga 2026-12-10T04:30Z', 'Yoga 2026-12-17', 'Yoga 2026-12-24T04:30Z']
    # Giving it an hour gives them all that hour.
    yoga.change('all', '2026-12-17T04:30:00Z', when=timed('2026-12-17T18:00:00+05:30', '2026-12-17T20:00:00+05:30'))
    assert yoga.all()[:4] == ['Yoga 2026-12-03T12:30Z', 'Yoga 2026-12-10T12:30Z', 'Yoga 2026-12-17T12:30Z', 'Yoga 2026-12-24T12:30Z']
    # Without saying which one is meant, nothing changes.
    assert yoga.planner.call('PATCH', f'/events/{yoga.id}', {'scope': 'all', 'title': 'Lost'}).status == 404


def test_moving_one_weekday_of_several_and_deleting_the_rest(clean):
    p = clean
    run = p.add('Run', timed('2026-12-07T06:00:00+05:30', '2026-12-07T07:00:00+05:30'), rule='FREQ=WEEKLY;BYDAY=MO,WE,FR')['id']

    def dates(last):
        return [i['start'][8:10] for i in p.list('2026-12-01', last)]
    p.ok('PATCH', f'/events/{run}', {'scope': 'all', 'origin': '2026-12-16T00:30:00Z', 'when': timed('2026-12-17T06:00:00+05:30', '2026-12-17T07:00:00+05:30')})
    assert dates('2026-12-20') == ['07', '10', '11', '14', '17', '18']
    done = p.ok('DELETE', f'/events/{run}?scope=following&origin=2026-12-14T00:30:00Z')
    assert dates('2027-12-01') == ['07', '10', '11']
    p.ok('POST', '/undo', done)
    assert len(dates('2026-12-20')) == 6
    for d in ('07', '10', '11'):
        p.ok('DELETE', f'/events/{run}?scope=one&origin=2026-12-{d}T00:30:00Z')
    p.ok('DELETE', f'/events/{run}?scope=following&origin=2026-12-14T00:30:00Z')  # nothing is left before it, so all of it goes
    assert dates('2027-12-01') == []


def test_search_finds_a_series_once_what_comes_next_first(clean):
    p = clean
    p.add('Dentist', timed('2020-01-10T10:00:00Z', '2020-01-10T11:00:00Z'), notes='Dr. 100% Rao_k')
    p.add('Dentist again', timed('2099-01-10T10:00:00Z', '2099-01-10T11:00:00Z'))
    p.add('Dentist bill', whole('2021-01-01'), rule='FREQ=MONTHLY')

    def find(text):
        return p.ok('GET', f'/search?q={quote(text)}')['events']
    found = find('dentist')
    assert [i['title'] for i in found] == ['Dentist bill', 'Dentist again', 'Dentist']
    assert found[0]['start'] >= (datetime.now(UTC) - timedelta(days=1)).date().isoformat()
    assert len(find('100% rao_K')) == 1
    assert len(find('100_')) == 0
    assert p.call('GET', '/search?q=%20').status == 400


def test_a_calendar_that_can_only_be_read_and_deleting_one(clean):
    p = clean
    work = p.ok('POST', '/calendars', {'name': 'Work', 'color': '#008A17'})['id']
    meeting = p.add('Meeting', whole('2026-12-25'), calendar_id=work)['id']
    p.pa.rows('update pl_calendar set writable=false where id=$1', work)
    assert p.call('PATCH', f'/events/{meeting}', {'title': 'x'}).status == 403
    assert p.call('DELETE', f'/events/{meeting}').status == 403
    mine = p.add('Mine', whole('2026-12-25'))['id']
    assert p.call('PATCH', f'/events/{mine}', {'calendar_id': work}).status == 403
    p.ok('DELETE', f'/calendars/{work}')
    assert short(p.list('2026-12-25', '2026-12-25')) == ['Mine 2026-12-25']


def test_somebody_elses_event(clean):
    """Google says which events are not yours. Only what concerns nobody else can change, for one occurrence as for all."""
    id = clean.add('Theirs', timed('2026-12-21T10:00:00Z', '2026-12-21T11:00:00Z'), rule='FREQ=DAILY')['id']
    clean.pa.rows("update pl_event set google_info='{\"locked\": true}' where id=$1", id)
    one = {'scope': 'one', 'origin': '2026-12-22T10:00:00Z'}
    assert clean.call('PATCH', f'/events/{id}', one | {'title': 'Mine'}).status == 403
    clean.ok('PATCH', f'/events/{id}', one | {'color': 3})
    assert clean.call('PATCH', f'/events/{id}', one | {'title': 'Mine'}).status == 403
    assert clean.call('PATCH', f'/events/{id}', one | {'scope': 'following', 'color': 4}).status == 403
    assert clean.list('2026-12-22', '2026-12-22')[0]['google'] == {'locked': True}


RULES = ['FREQ=DAILY;INTERVAL=3', 'FREQ=WEEKLY;BYDAY=TU,SA', 'FREQ=MONTHLY;BYDAY=2TU', 'FREQ=MONTHLY;BYMONTHDAY=-1', 'FREQ=DAILY;COUNT=30', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;UNTIL=20270301']


@pytest.mark.parametrize(('rule', 'all_day'), list(product(RULES, (False, True))))
def test_random_changes_nothing_else_moves_and_undo_restores_everything(clean, rule, all_day):
    p = clean
    n = 7 + len(rule) * 1000 + all_day

    def pick(k):
        nonlocal n
        n = n * 48271 % 2147483647
        return n % k

    def everything():
        return p.list('2026-11-01', '2027-06-30')
    id = p.add('S', whole('2026-11-03', '2026-11-04') if all_day else timed('2026-11-03T21:00:00+05:30', '2026-11-04T01:00:00+05:30'), rule=rule)['id']
    now = everything()
    for step in range(6):
        series = [i for i in now if i['event'] == id and i['origin']]
        if len(series) < 4:
            break
        at, scope, title = series[1 + pick(len(series) - 1)], ('one', 'following', 'all')[pick(3)], f'T{step}'
        event = f'/events/{at["event"]}'
        done = p.ok('PATCH', event, {'scope': scope, 'origin': at['origin'], 'title': title})
        after = everything()
        assert [i['start'] for i in after] == [i['start'] for i in now], f'{scope}: the days stay'
        assert scope != 'one' or sum(i['title'] == title for i in after) == 1
        p.ok('POST', '/undo', done)
        assert everything() == now, f'{scope}: undo'
        gone = p.ok('DELETE', f'{event}?scope={scope}&origin={at["origin"]}')
        out = [i for i in now if i['event'] == at['event'] and (scope == 'all' or (i['origin'] == at['origin'] if scope == 'one' else i['origin'] >= at['origin']))]
        assert [i['start'] for i in everything()] == [i['start'] for i in now if i not in out], f'{scope}: delete'
        p.ok('POST', '/undo', gone)
        assert everything() == now, f'{scope}: undo delete'
        p.ok('PATCH', event, {'scope': 'one', 'origin': at['origin'], 'title': 'changed'})
        now = everything()


def test_open_windows_hear_of_every_change(clean):
    import httpx
    with httpx.stream('GET', f'{clean.pa.origin}/api/apps/planner/stream', headers={'cookie': clean.pa.cookie}, timeout=10) as window:
        assert window.headers['content-type'].startswith('text/event-stream')
        lines = (line for line in window.iter_lines() if line.startswith('data:'))
        clean.add('News', whole('2026-12-25'))
        assert re.sub(r'\s', '', next(lines)) == 'data:{"events":true}'
        clean.ok('POST', '/lists', {'name': 'Home', 'color': '#00b894'})
        assert re.sub(r'\s', '', next(lines)) == 'data:{"meta":true}'
