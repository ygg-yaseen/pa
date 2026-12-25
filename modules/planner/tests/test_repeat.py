"""Repeat rules. The examples are those printed in the iCalendar standard (RFC 5545, 3.8.5.3), with their published answers."""

import json
import time
from pathlib import Path

import pytest

from ..days import date_of, day_of
from ..repeat import first_day, format_rule, move_rule, next_due, parse_rule, pin_rule, rule_days
from ..series import Series, for_storing, last_end, occurrences
from ..zone import DAY, instant, iso, moment


def days(rule: str, start: str, n: int) -> list[str]:
    first = day_of(start)
    return [date_of(d) for d in rule_days(parse_rule(rule), first, first, first + 5000)[:n]]


@pytest.mark.parametrize(('rule', 'start', 'answer'), [
    ('FREQ=DAILY;INTERVAL=10;COUNT=5', '1997-09-02', {1997: '09-02 09-12 09-22 10-02 10-12'}),
    ('FREQ=WEEKLY;COUNT=10;WKST=SU;BYDAY=TU,TH', '1997-09-02', {1997: '09-02 09-04 09-09 09-11 09-16 09-18 09-23 09-25 09-30 10-02'}),
    ('FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH', '1997-09-02', {1997: '09-02 09-04 09-16 09-18 09-30 10-02 10-14 10-16'}),
    ('FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO', '1997-08-05', {1997: '08-05 08-10 08-19 08-24'}),
    ('FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU', '1997-08-05', {1997: '08-05 08-17 08-19 08-31'}),
    ('FREQ=MONTHLY;COUNT=10;BYDAY=1FR', '1997-09-05', {1997: '09-05 10-03 11-07 12-05', 1998: '01-02 02-06 03-06 04-03 05-01 06-05'}),
    ('FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU', '1997-09-07', {1997: '09-07 09-28 11-02 11-30', 1998: '01-04 01-25 03-01 03-29 05-03 05-31'}),
    ('FREQ=MONTHLY;COUNT=6;BYDAY=-2MO', '1997-09-22', {1997: '09-22 10-20 11-17 12-22', 1998: '01-19 02-16'}),
    ('FREQ=MONTHLY;BYMONTHDAY=-3', '1997-09-28', {1997: '09-28 10-29 11-28 12-29', 1998: '01-29 02-26'}),
    ('FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1', '1997-09-30', {1997: '09-30 10-01 10-31 11-01 11-30 12-01 12-31', 1998: '01-01 01-31 02-01'}),
    ('FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15', '1997-09-10', {1997: '09-10 09-11 09-12 09-13 09-14 09-15', 1999: '03-10 03-11 03-12 03-13'}),
    ('FREQ=YEARLY;COUNT=10;BYMONTH=6,7', '1997-06-10', {1997: '06-10 07-10', 1998: '06-10 07-10', 1999: '06-10 07-10', 2000: '06-10 07-10', 2001: '06-10 07-10'}),
    ('FREQ=YEARLY;INTERVAL=3;COUNT=10;BYYEARDAY=1,100,200', '1997-01-01', {1997: '01-01 04-10 07-19', 2000: '01-01 04-09 07-18', 2003: '01-01 04-10 07-19', 2006: '01-01'}),
    ('FREQ=YEARLY;BYDAY=20MO', '1997-05-19', {1997: '05-19', 1998: '05-18', 1999: '05-17'}),
    ('FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO', '1997-05-12', {1997: '05-12', 1998: '05-11', 1999: '05-17'}),
    ('FREQ=YEARLY;BYMONTH=3;BYDAY=TH', '1997-03-13', {1997: '03-13 03-20 03-27', 1998: '03-05 03-12 03-19 03-26', 1999: '03-04 03-11 03-18 03-25'}),
    ('FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', '1998-02-13', {1998: '02-13 03-13 11-13', 1999: '08-13', 2000: '10-13'}),
    ('FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13', '1997-09-13', {1997: '09-13 10-11 11-08 12-13', 1998: '01-10 02-07 03-07 04-11 05-09 06-13'}),
    ('FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8', '1996-11-05', {1996: '11-05', 2000: '11-07', 2004: '11-02'}),
    ('FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3', '1997-09-04', {1997: '09-04 10-07 11-06'}),
    ('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2', '1997-09-29', {1997: '09-29 10-30 11-27 12-30', 1998: '01-29 02-26 03-30'}),
    ('FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5', '2007-01-15', {2007: '01-15 01-30 02-15 03-15 03-30'}),
])
def test_the_examples_of_the_standard(rule, start, answer):
    want = [f'{year}-{d}' for year, some in answer.items() for d in some.split()]
    assert days(rule, start, len(want)) == want


def test_starting_late_gives_the_same_days_and_the_first_day_always_counts():
    rule, start, late, end = parse_rule('FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,TH'), day_of('2020-01-02'), day_of('2026-06-01'), day_of('2027-01-01')
    assert rule_days(rule, start, late, end) == [d for d in rule_days(rule, start, start, end) if d >= late]
    # 23 December 2026 is a Wednesday, so a Monday rule skips it, but it is where the series begins
    assert days('FREQ=WEEKLY;BYDAY=MO;COUNT=3', '2026-12-23', 9) == ['2026-12-23', '2026-12-28', '2027-01-04']
    assert date_of(first_day(parse_rule('FREQ=WEEKLY;BYDAY=MO'), day_of('2026-12-23'))) == '2026-12-28'
    assert days('FREQ=YEARLY', '2024-02-29', 3) == ['2024-02-29', '2028-02-29', '2032-02-29']
    assert days('FREQ=MONTHLY;BYMONTHDAY=30;BYMONTH=2', '2026-01-05', 3) == ['2026-01-05']  # 30 February never comes


def test_rules_are_read_strictly_and_written_back_the_same():
    for wrong in ('', 'FREQ=HOURLY', 'FREQ=DAILY;INTERVAL=0', 'FREQ=WEEKLY;BYDAY=XX', 'FREQ=MONTHLY;BYMONTHDAY=32', 'FREQ=DAILY;UNTIL=soon',
                  'FREQ=DAILY;UNTIL=20269999', 'FREQ=DAILY;UNTIL=20260230T100000Z', 'FREQ=DAILY;BYHOUR=9,17', 'FREQ=DAILY;COUNT=١'):
        assert parse_rule(wrong) is None, wrong
    for same in ('FREQ=DAILY', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;UNTIL=20270101', 'FREQ=MONTHLY;BYDAY=-1FR;COUNT=4', 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25;WKST=SU'):
        assert format_rule(parse_rule(f'RRULE:{same}')) == same


def test_the_screens_read_rules_in_the_same_way():
    """rules.json is what both have to answer; see also rules.test.js."""
    cases = json.loads(Path(__file__).with_name('rules.json').read_text())
    for text, wanted in cases['read']:
        rule = parse_rule(text)
        assert (rule and format_rule(rule)) == wanted, text
    for text, start, wanted in cases['first']:
        assert date_of(first_day(parse_rule(text), day_of(start))) == wanted, text
    for text, before, after, wanted in cases['move']:
        assert format_rule(move_rule(parse_rule(text), day_of(before), day_of(after))) == wanted, text


@pytest.mark.parametrize(('rule', 'before', 'after', 'then'), [
    ('FREQ=WEEKLY;BYDAY=WE', '2026-12-23', '2026-12-24', 'FREQ=WEEKLY;BYDAY=TH'),
    ('FREQ=WEEKLY;BYDAY=MO,WE,FR', '2026-12-23', '2026-12-24', 'FREQ=WEEKLY;BYDAY=MO,TH,FR'),
    ('FREQ=MONTHLY;BYMONTHDAY=25', '2026-12-25', '2026-12-27', 'FREQ=MONTHLY;BYMONTHDAY=27'),
    ('FREQ=MONTHLY;BYDAY=2TU', '2026-12-08', '2026-12-16', 'FREQ=MONTHLY;BYDAY=3WE'),
    ('FREQ=MONTHLY;BYDAY=-1FR', '2026-12-25', '2026-12-31', 'FREQ=MONTHLY;BYDAY=-1TH'),
    ('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-11-30', '2026-12-31', 'FREQ=MONTHLY;BYMONTHDAY=-1'),
    ('FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=31', '2026-12-31', '2027-01-01', 'FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1'),
    ('FREQ=DAILY', '2026-12-31', '2027-01-01', 'FREQ=DAILY'),
])
def test_a_rule_follows_when_one_of_its_days_moves(rule, before, after, then):
    assert format_rule(move_rule(parse_rule(rule), day_of(before), day_of(after))) == then


@pytest.mark.parametrize(('rule', 'due', 'today', 'then'), [
    ('FREQ=DAILY', '2026-12-20', '2026-12-25', ('2026-12-26', 'FREQ=DAILY')),  # late: not once for every day missed
    ('FREQ=DAILY', '2026-12-28', '2026-12-25', ('2026-12-29', 'FREQ=DAILY')),  # early
    ('FREQ=DAILY;INTERVAL=3', '2026-12-20', '2026-12-25', ('2026-12-26', 'FREQ=DAILY;INTERVAL=3')),
    ('FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', '2026-12-25', '2027-01-02', ('2027-01-08', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR')),
    ('FREQ=WEEKLY;BYDAY=WE', '2026-12-26', '2026-12-26', ('2026-12-30', 'FREQ=WEEKLY;BYDAY=WE')),  # put off to a Saturday
    ('FREQ=MONTHLY;BYMONTHDAY=31', '2026-12-31', '2026-12-31', ('2027-01-31', 'FREQ=MONTHLY;BYMONTHDAY=31')),
    ('FREQ=MONTHLY;BYMONTHDAY=-1', '2027-01-31', '2027-01-31', ('2027-02-28', 'FREQ=MONTHLY;BYMONTHDAY=-1')),
    ('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', '2028-02-29', '2028-02-29', ('2032-02-29', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29')),
    ('FREQ=DAILY;COUNT=3', '2026-12-25', '2026-12-25', ('2026-12-26', 'FREQ=DAILY;COUNT=2')),
    ('FREQ=DAILY;COUNT=3', '2026-12-20', '2026-12-25', None),  # all three days have gone by
    ('FREQ=DAILY;COUNT=1', '2026-12-25', '2026-12-25', None),
    ('FREQ=WEEKLY;BYDAY=FR;UNTIL=20261231', '2026-12-25', '2026-12-25', None),
])
def test_the_next_day_of_a_repeating_task(rule, due, today, then):
    assert next_due(rule, due, today) == then


def test_a_repeating_task_keeps_its_day():
    assert pin_rule('FREQ=WEEKLY', '2026-12-25') == 'FREQ=WEEKLY;BYDAY=FR'
    assert pin_rule('FREQ=MONTHLY;INTERVAL=2', '2026-12-25') == 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=25'
    assert pin_rule('FREQ=YEARLY', '2026-12-25') == 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25'
    assert pin_rule('FREQ=WEEKLY;BYDAY=MO', '2026-12-25') == 'FREQ=WEEKLY;BYDAY=MO'
    assert pin_rule('FREQ=DAILY', '2026-12-25') == 'FREQ=DAILY'


def test_clocks_that_change():
    # In New York 02:30 did not happen on 14 March 2027, and 01:30 happens twice on 7 November.
    assert iso(instant(moment('2027-03-14T02:30:00Z'), 'America/New_York')) == '2027-03-14T07:30:00.000Z'
    assert iso(instant(moment('2027-11-07T01:30:00Z'), 'America/New_York')) == '2027-11-07T05:30:00.000Z'


def test_rules_made_to_keep_pa_busy_are_quick():
    """Anybody can send an invitation with a rule like these."""
    start, began = moment('1000-01-01T10:00:00Z'), time.perf_counter()
    for rule in ('FREQ=DAILY;COUNT=5;BYMONTH=2;BYMONTHDAY=30', 'FREQ=DAILY;COUNT=100000', 'FREQ=WEEKLY;COUNT=100000', 'FREQ=YEARLY;COUNT=100000;BYDAY=53MO',
                 'FREQ=YEARLY;INTERVAL=100000', 'FREQ=DAILY;UNTIL=99991231T235959Z', 'FREQ=MONTHLY;UNTIL=99991231', 'FREQ=DAILY;INTERVAL=100000;COUNT=100000'):
        s = Series(False, start, start + DAY // 24, 'Asia/Kolkata', rule)
        last_end(s)
        for _ in range(3):
            occurrences(s, moment('2026-12-01T00:00:00Z'), moment('2027-01-01T00:00:00Z'))
    assert time.perf_counter() - began < 1.5


def test_for_ever_as_some_calendars_write_it():
    s = Series(False, moment('2026-12-25T10:00:00Z'), moment('2026-12-25T11:00:00Z'), 'America/New_York', 'FREQ=DAILY;UNTIL=99991231')
    assert for_storing(s, s.rule) == 'FREQ=DAILY;UNTIL=99991231T045959Z'  # and not a day in the year 10000
    assert len(occurrences(s, moment('2030-01-01T00:00:00Z'), moment('2030-01-08T00:00:00Z'))) == 7
