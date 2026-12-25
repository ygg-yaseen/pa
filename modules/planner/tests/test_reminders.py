"""What the Mac is told to remind of."""

import re
import time
from datetime import datetime
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

import pytest

from ..calls import call_in
from ..reminders import reminders
from ..zone import moment
from .conftest import KOL, timed, whole

NOW = moment('2026-12-25T08:00:00+05:30')


def at(start, end):
    return timed(f'{start}:00+05:30', f'{end}:00+05:30')


class Said:
    def __init__(self, planner):
        self.planner, self.ok, self.add, self.task = planner, planner.ok, planner.add, planner.task
        planner.pa.rows('delete from pl_habit')
        planner.pa.rows('delete from pl_setting')

    def all(self, now=NOW, zone=KOL):
        return self.planner.pa.run(reminders(self.planner.pa.db, zone, now))

    def list(self, now=NOW, zone=KOL):
        """"Fri 25 09:50 Dentist: 10 – 10:30 am", with plain spaces"""
        return [f'{datetime.fromisoformat(r["at"]).astimezone(ZoneInfo(zone)):%a %d %H:%M} {r["title"]}: {r["text"]}'.replace('\u00a0', ' ').replace('\u2060', '')
                for r in self.all(now, zone)]


@pytest.fixture
def said(clean):
    return Said(clean)


def test_events_as_the_calendar_says_or_as_they_say_themselves(said):
    said.add('Dentist', at('2026-12-25T10:00', '2026-12-25T10:30'), location='City\nClinic')
    said.add('Flight', at('2026-12-26T22:00', '2026-12-27T01:00'), reminders=[0, 60, 1440, 2880])  # two days before is over
    said.add('Quiet', at('2026-12-25T12:00', '2026-12-25T13:00'), reminders=[])
    said.add('Over', at('2026-12-25T07:00', '2026-12-25T07:30'))
    said.add('Party', at('2026-12-31T22:00', '2027-01-01T00:00'), reminders=[10_080 - 720], location='https://example.com/map')
    assert said.list() == [
        'Fri 25 09:50 Dentist: 10 – 10:30 am · City Clinic',
        'Fri 25 10:00 Party: Thu, 31 Dec, 10 pm – 12 am',
        'Fri 25 22:00 Flight: Tomorrow, from 10 pm',
        'Sat 26 21:00 Flight: From 10 pm',
        'Sat 26 22:00 Flight: From 10 pm',
    ]


@pytest.mark.parametrize(('text', 'link'), [
    ('https://meet.google.com/abc-defg-hij', 'https://meet.google.com/abc-defg-hij'),
    ('Join Zoom Meeting\nhttps://us02web.zoom.us/j/123?pwd=aB1.\n\nFind your number: https://us02web.zoom.us/u/kd1', 'https://us02web.zoom.us/j/123?pwd=aB1'),
    ('Help <https://support.zoom.us/hc> or <a href="https://acme.zoom.us/j/9?pwd=x&amp;from=mail">join</a>', 'https://acme.zoom.us/j/9?pwd=x&from=mail'),
    ('(https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d)', 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d'),
    ('https://acme.webex.com/acme/j.php?MTID=m1', 'https://acme.webex.com/acme/j.php?MTID=m1'),
    ('https://facetime.apple.com/join#v=1&p=a', 'https://facetime.apple.com/join#v=1&p=a'),
    ('Options: https://teams.microsoft.com/meetingOptions/?id=1', None), ('http://zoom.us/j/1', None), ('https://zoom.us.example.com/j/1', None),
    ('https://example.com/zoom.us/j/1', None), ('https://maps.example.com/clinic', None), ('Room 4', None), ('https://zoom.us/download', None),
])
def test_a_link_into_a_video_call_is_found(text, link):
    assert call_in(text) == link
    assert call_in(None, text) == link


def test_looking_for_a_link_is_quick():
    """Anybody can send an invitation with a text like this."""
    began = time.perf_counter()
    for text in ('https://' + 'a.' * 4000, 'https://' * 1000, 'https://' + 'a-' * 4000 + 'zoom.us/j', 'https://x.webex.com/' + 'a/' * 4000):
        assert call_in(text) is None
    assert time.perf_counter() - began < 0.5


def test_a_reminder_says_where_to_join(said):
    said.add('Stand-up', at('2026-12-25T10:00', '2026-12-25T10:30'), notes='Join: https://zoom.us/j/42')
    said.add('Lunch', at('2026-12-25T13:00', '2026-12-25T14:00'), location='https://maps.example.com/cafe')
    assert [(r['title'], r.get('call')) for r in said.all()] == [('Stand-up', 'https://zoom.us/j/42'), ('Lunch', None)]


def test_seconds_are_left_out(said):
    said.add('Odd', timed('2026-12-25T09:15:40Z', '2026-12-25T10:20:10Z'), reminders=[1])
    assert said.list() == ['Fri 25 14:44 Odd: 2:45 – 3:50 pm']


def test_whole_days_are_reminded_of_only_when_they_say_so(said):
    said.add('Birthday', whole('2026-12-27'))
    said.add('Trip', whole('2026-12-27', '2026-12-29'), reminders=[900, 0])
    assert said.list() == ['Sat 26 09:00 Trip: Tomorrow until Tue, 29 Dec', 'Sun 27 00:00 Trip: Today until Tue, 29 Dec']


def test_a_series_without_what_was_taken_out_and_with_what_was_moved(said):
    id = said.add('Gym', at('2026-12-21T09:00', '2026-12-21T10:00'), rule='FREQ=DAILY;COUNT=9')['id']
    said.ok('DELETE', f'/events/{id}?scope=one&origin=2026-12-26T03:30:00Z')
    said.ok('PATCH', f'/events/{id}', {'scope': 'one', 'origin': '2026-12-27T03:30:00Z', 'when': at('2026-12-27T18:00', '2026-12-27T19:00')})
    assert said.list() == ['Fri 25 08:50 Gym: 9 – 10 am', 'Sun 27 17:50 Gym: 6 – 7 pm', 'Mon 28 08:50 Gym: 9 – 10 am', 'Tue 29 08:50 Gym: 9 – 10 am']
    assert said.all()[0]['path'] == '/planner/calendar?' + urlencode({'date': '2026-12-25', 'event': id, 'origin': '2026-12-25T03:30:00Z'})


def test_tasks_at_their_time_and_in_the_morning_those_that_only_have_a_day(said):
    said.task('Call Sam', due='2026-12-25', due_time='17:00')
    said.task('Pay rent', due='2026-12-26', due_time='11:30', reminders=[1440, 30])
    said.task('Buy milk', due='2026-12-26')
    said.task('Water the plants', due='2026-12-26')
    read = said.task('Read', due='2026-12-27')['id']
    said.task('Some day')
    said.task('Late', due='2026-12-24')
    assert said.list() == [
        'Fri 25 11:30 Pay rent: Due tomorrow at 11:30 am', 'Fri 25 17:00 Call Sam: Due at 5 pm',
        'Sat 26 09:00 2 tasks for today: Buy milk, Water the plants', 'Sat 26 11:00 Pay rent: Due at 11:30 am', 'Sun 27 09:00 Read: For today']
    said.ok('POST', f'/tasks/{read}/done', {'done': True})
    said.ok('PATCH', '/settings', {'task_reminder': '07:30', 'clock': '24'})
    assert said.list()[1:] == ['Fri 25 17:00 Call Sam: Due at 17:00', 'Sat 26 07:30 2 tasks for today: Buy milk, Water the plants', 'Sat 26 11:00 Pay rent: Due at 11:30']
    said.ok('PATCH', '/settings', {'task_reminder': None, 'clock': '12'})
    assert not any('tasks for today' in r for r in said.list())


def test_where_somebody_is_counts_also_when_the_clocks_change(said):
    said.add('Call', at('2026-03-28T10:00', '2026-03-28T11:00'))
    said.add('Fair', whole('2026-03-29'), reminders=[0, 900])
    assert said.list(moment('2026-03-27T12:00:00Z'), 'Europe/Berlin') == ['Sat 28 05:20 Call: 5:30 – 6:30 am', 'Sat 28 09:00 Fair: Tomorrow', 'Sun 29 00:00 Fair: Today']


def test_not_more_than_macos_can_keep_soonest_first(said):
    said.add('Often', at('2026-12-20T09:00', '2026-12-20T09:15'), rule='FREQ=DAILY', reminders=[0, 5, 10])
    kept = said.all()
    assert len(kept) == len({r['key'] for r in kept}) == 60
    assert [r['at'] for r in kept] == sorted(r['at'] for r in kept)
    now = said.ok('GET', '/reminders?zone=Asia/Kolkata')
    assert now and all(moment(r['at']) > time.time() * 1000 for r in now)
    assert all(re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z', r['at']) for r in now)
