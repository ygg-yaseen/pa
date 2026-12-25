"""Habits: something to do again and again, on certain weekdays or so many times a week on any days."""

import asyncio
from dataclasses import dataclass
from typing import Annotated

from fastapi import Path, Query
from pydantic import AfterValidator, model_validator

from base.db import Database
from base.fields import Day, Id, whole, words
from base.sessions import Db
from base.web import Exactly, Problem, Router, rule

from .days import day_of, weekday
from .fields import Clock, Colour
from .live import tell
from .settings import read_settings


@dataclass
class Habit:
    id: int
    name: str
    color: str
    days: list[int] | None  # 0 is Sunday
    times: int | None  # a week
    remind_at: str | None
    ticks: set[int]  # the days on which it was done

    def due_on(self, day: int) -> bool:
        return self.days is None or weekday(day) in self.days

    def done_in_week(self, first: int) -> int:
        return sum(day in self.ticks for day in range(first, first + 7))

    def streaks(self, today: int, week_start: int) -> dict:
        """How many days or weeks in a row went well, now and at best. Today and this week can still be made good, so
        they never end a streak."""
        if not self.ticks:
            return {'streak': 0, 'best': 0}
        first = min(self.ticks)
        if self.times is None:
            went = [(day in self.ticks, day == today) for day in range(first, today + 1) if self.due_on(day)]
        else:
            went = [(self.done_in_week(w) >= self.times, w + 7 > today) for w in range(week_of(first, week_start), today + 1, 7)]
        streak = best = 0
        for good, still_open in went:
            streak = streak + 1 if good else streak if still_open else 0
            best = max(best, streak)
        return {'streak': streak, 'best': best}


def week_of(day: int, week_start: int) -> int:
    return day - (weekday(day) - week_start) % 7


async def read_habits(db: Database) -> list[Habit]:
    rows = await db.rows('''select id, name, color, days, times, to_char(remind_at,'HH24:MI') remind_at,
        array(select day::text from pl_habit_day where habit_id=h.id) ticks from pl_habit h order by id''')
    return [Habit(**r | {'ticks': set(map(day_of, r['ticks']))}) for r in rows]


router = Router()
OK = {'ok': True}


class HabitBody(Exactly):
    name: words(100, 'Give the habit a name')
    color: Colour
    days: Annotated[list[whole(0, 6)], rule(len, 'Choose at least one day'), AfterValidator(lambda v: sorted(set(v)))] | None
    times: whole(1, 7) | None
    remind_at: Clock | None

    @model_validator(mode='after')
    def _one_or_the_other(self):
        if (self.days is None) == (self.times is None):
            raise ValueError('Choose the days, or how often a week')
        return self


def _found(number: int):
    if not number:
        raise Problem(404, 'This habit no longer exists')


@router.get('/habits')
async def list_habits(first: Annotated[Day, Query(alias='from')], last: Annotated[Day, Query(alias='to')], today: Day, db: Db):
    settings, habits = await asyncio.gather(read_settings(db), read_habits(db))
    since, until = day_of(first), day_of(last)
    return [{'id': h.id, 'name': h.name, 'color': h.color, 'days': h.days, 'times': h.times, 'remind_at': h.remind_at,
             'done': sorted(d for d in h.ticks if since <= d <= until)} | h.streaks(day_of(today), settings['week_start']) for h in habits]


@router.post('/habits', status_code=201)
async def new_habit(b: HabitBody, db: Db):
    made = await db.one('insert into pl_habit(name,color,days,times,remind_at) values ($1,$2,$3,$4,$5) returning id', b.name, b.color, b.days, b.times, b.remind_at)
    tell(db, habits=True)
    return made


@router.put('/habits/{id}')
async def change_habit(id: Id, b: HabitBody, db: Db):
    _found(await db.run('update pl_habit set name=$2, color=$3, days=$4, times=$5, remind_at=$6 where id=$1', id, b.name, b.color, b.days, b.times, b.remind_at))
    tell(db, habits=True)
    return OK


@router.delete('/habits/{id}')
async def delete_habit(id: Id, db: Db):
    _found(await db.run('delete from pl_habit where id=$1', id))
    tell(db, habits=True)
    return OK


class Tick(Exactly):
    done: bool


@router.put('/habits/{id}/days/{day}')
async def tick(id: Id, day: Annotated[Day, Path()], b: Tick, db: Db):
    _found(await db.value('select count(*) from pl_habit where id=$1', id))
    await db.run('insert into pl_habit_day values ($1,$2) on conflict do nothing' if b.done else 'delete from pl_habit_day where habit_id=$1 and day=$2', id, day)
    tell(db, habits=True)
    return OK
