"""Habits, their streaks and what to be reminded of them."""

import pytest

from ..days import day_of
from ..habits import Habit
from ..reminders import reminders
from ..zone import moment
from .conftest import KOL

FRI = '2026-12-25'
ON = day_of(FRI)
EVERY = {'color': '#00b894', 'days': [0, 1, 2, 3, 4, 5, 6], 'times': None, 'remind_at': None}


def days(*some):
    return {day_of(d) for d in some}


def run(first, n):
    return {day_of(first) + i for i in range(n)}


THREE = days('2026-12-07', '2026-12-09', '2026-12-13', '2026-12-16', '2026-12-21')


@pytest.mark.parametrize(('on_days', 'times', 'ticks', 'today', 'week_start', 'now', 'best'), [
    (EVERY['days'], None, set(), ON, 0, 0, 0),
    (EVERY['days'], None, run('2026-12-21', 5), ON, 0, 5, 5),
    (EVERY['days'], None, run('2026-12-21', 4), ON, 0, 4, 4),  # today is not over yet
    (EVERY['days'], None, run('2026-12-14', 10), ON, 0, 0, 10),  # yesterday was missed
    ([1, 2, 3, 4, 5], None, run('2026-12-14', 5) | run('2026-12-21', 5), ON, 0, 10, 10),  # the weekend does not matter
    ([1, 2, 3, 4, 5], None, days('2026-12-19', '2026-12-20'), day_of('2026-12-20'), 0, 0, 0),  # nor does what was done then
    (EVERY['days'], None, days('2026-12-25', '2026-12-26'), ON, 0, 1, 1),  # the future does not count
    (None, 2, THREE, ON, 0, 2, 2),  # weeks from Sunday; this one can still be made
    (None, 2, THREE, ON, 1, 0, 1),  # weeks from Monday: the 13th belongs to the week before
    (None, 2, THREE | {ON}, ON, 0, 3, 3),
])
def test_streaks(on_days, times, ticks, today, week_start, now, best):
    assert Habit(1, 'x', '#000000', on_days, times, None, ticks).streaks(today, week_start) == {'streak': now, 'best': best}


class Habits:
    def __init__(self, planner):
        self.ok, self.call, self.pa = planner.ok, planner.call, planner.pa
        self.pa.rows('delete from pl_habit')

    def add(self, name, **more):
        return self.ok('POST', '/habits', {'name': name} | EVERY | more)['id']

    def list(self):
        return self.ok('GET', f'/habits?from=2026-12-20&to=2026-12-26&today={FRI}')

    def tick(self, id, day, done=True):
        self.ok('PUT', f'/habits/{id}/days/{day}', {'done': done})


@pytest.fixture
def habits(clean):
    return Habits(clean)


def test_add_tick_change_and_delete(habits):
    read, gym = habits.add('Read'), habits.add('Gym', days=None, times=3)
    for day in ('2026-12-24', FRI, FRI, '2026-12-13'):
        habits.tick(read, day)
    habits.tick(gym, '2026-12-22')
    a, b = habits.list()
    assert a == {'id': read, 'name': 'Read'} | EVERY | {'done': [ON - 1, ON], 'streak': 2, 'best': 2}
    assert (b['times'], b['days'], b['done'], b['streak']) == (3, None, [day_of('2026-12-22')], 0)
    habits.tick(read, FRI, False)
    habits.ok('PUT', f'/habits/{read}', {'name': 'Read a book'} | EVERY | {'days': [5, 1, 5], 'remind_at': '20:30'})
    a = habits.list()[0]
    assert (a['name'], a['days'], a['remind_at'], a['done']) == ('Read a book', [1, 5], '20:30', [ON - 1])
    assert habits.call('PUT', f'/habits/999/days/{FRI}', {'done': True}).status == 404
    habits.ok('DELETE', f'/habits/{read}')
    assert habits.call('DELETE', f'/habits/{read}').status == 404
    assert len(habits.list()) == 1


@pytest.mark.parametrize('wrong', [{'days': None}, {'times': 2}, {'days': []}, {'days': [7]}, {'days': None, 'times': 8}, {'name': ' '}, {'color': 'red'}, {'remind_at': '25:00'}])
def test_wrong_habits_are_refused(planner, wrong):
    assert planner.call('POST', '/habits', {'name': 'Wrong'} | EVERY | wrong).status == 400


def test_a_day_that_does_not_exist(habits):
    assert habits.call('PUT', f'/habits/{habits.add("Read")}/days/2026-13-01', {'done': True}).status == 404


def test_reminders_until_they_are_done(habits):
    now = moment('2026-12-25T18:00:00+05:30')

    def said():
        return [f'{r["at"][:16]} {r["title"]}: {r["text"]}' for r in habits.pa.run(reminders(habits.pa.db, KOL, now))]
    read, _, swim = habits.add('Read', remind_at='20:00'), habits.add('Walk', remind_at='20:00', days=[5]), habits.add('Swim', remind_at='07:30', days=None, times=1)
    assert said()[:4] == ['2026-12-25T14:30 2 habits for today: Read, Walk', '2026-12-26T02:00 Swim: Habit for today',
                          '2026-12-26T14:30 Read: Habit for today', '2026-12-27T02:00 Swim: Habit for today']
    habits.tick(read, FRI)
    habits.tick(swim, '2026-12-21')
    assert said()[:3] == ['2026-12-25T14:30 Walk: Habit for today', '2026-12-26T14:30 Read: Habit for today', '2026-12-27T02:00 Swim: Habit for today']  # done for this week
    assert all(r < '2027-01-01' for r in said())
