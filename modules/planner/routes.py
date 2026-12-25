"""The Planner's addresses, below /api/apps/planner."""

import asyncio
import json
from typing import Annotated

from fastapi import Query
from fastapi.responses import StreamingResponse
from pydantic import AfterValidator

from base.db import Queries
from base.fields import Day, Id, line, maybe_words, part_of, sent, whole, words
from base.sessions import Db
from base.web import Body, Exactly, Problem, Router, rule

from . import habits, notes, task_routes
from .days import day_of
from .events import Scope, between, change_event, create_event, must_be_writable, remove_event, search
from .fields import Colour, Reminders, Repeat, Zone
from .live import listen, tell
from .offers import entries, offers
from .reminders import reminders
from .series import When, start_of
from .settings import SettingsChange, read_settings, write_settings
from .tasks import lists, search_tasks
from .undo import sweep, take_back
from .zone import DAY, moment

router = Router()
for part in (task_routes, habits, notes):
    router.include_router(part.router)

OK = {'ok': True}
Number = whole(1, 2**31 - 1, 'Choose a calendar')


# Everything the screens share

@router.get('/meta')
async def meta(db: Db):
    calendars, settings, own = await asyncio.gather(
        db.rows('select id, name, color, visible, writable, reminders, google_id from pl_calendar order by writable desc, id'), read_settings(db), lists(db))
    usable = [c['id'] for c in calendars if c['writable']]
    chosen = settings['default_calendar']
    return {'calendars': calendars, 'lists': own, 'others': [{'id': o.app, 'name': o.name, 'days': o.days} for o in offers(db)],
            'settings': settings | {'default_calendar': chosen if chosen in usable else next(iter(usable), None)}}


@router.patch('/settings')
async def change_settings(b: SettingsChange, db: Db):
    await write_settings(db, b)
    tell(db, meta=True)
    return OK


@router.get('/reminders')
async def list_reminders(zone: Zone, db: Db):
    """What to be reminded of next, for the Mac to say it even when PA is closed."""
    return await reminders(db, zone)


@router.get('/stream')
async def stream(db: Db):
    """Stays open and says when to load again, so changes made elsewhere show up by themselves."""
    async def news():
        heard = asyncio.Queue()
        stop = listen(db, heard.put_nowait)
        try:
            while True:
                try:
                    yield f'data: {json.dumps(await asyncio.wait_for(heard.get(), 25))}\n\n'
                except TimeoutError:
                    yield ':\n\n'  # so that nobody in between takes the connection for dead
        finally:
            stop()
    return StreamingResponse(news(), media_type='text/event-stream')


# Calendars

class Calendar(Exactly):
    name: words(100, 'Give the calendar a name')
    color: Colour


class CalendarFields(Calendar):
    visible: bool
    reminders: Reminders


CalendarChange = part_of(CalendarFields)


def _found[T](row: T | None) -> T:
    if not row:
        raise Problem(404, 'That calendar no longer exists')
    return row


async def keep_one(db: Queries, id: int):
    if await db.value('select array_agg(id) from pl_calendar where writable') == [id]:
        raise Problem(409, 'Keep at least one calendar')


@router.post('/calendars', status_code=201)
async def new_calendar(b: Calendar, db: Db):
    made = await db.one('insert into pl_calendar(name,color) values ($1,$2) returning id', b.name, b.color)
    tell(db, meta=True)
    return made


@router.patch('/calendars/{id}')
async def change_calendar(id: Id, b: CalendarChange, db: Db):
    values = sent(b)
    if not values:
        raise Problem(400, 'Nothing to change')
    _found(await db.run(f'update pl_calendar set {", ".join(f"{name}=${n}" for n, name in enumerate(values, 2))} where id=$1', id, *values.values()))
    tell(db, meta=True)
    return OK


@router.delete('/calendars/{id}')
async def delete_calendar(id: Id, db: Db):
    async with db.transaction() as t:
        calendar = _found(await t.one('select google_id from pl_calendar where id=$1 for update', id))
        if calendar['google_id']:
            raise Problem(409, 'This calendar belongs to Google. You can hide it in PA, or delete it in Google Calendar.')
        await keep_one(t, id)
        await t.run('delete from pl_calendar where id=$1', id)
    tell(db, meta=True, events=True)
    return OK


class MoveAll(Exactly):
    to: Number


@router.post('/calendars/{id}/move')
async def move_all(id: Id, b: MoveAll, db: Db):
    """Everything in a calendar that is only in PA goes to another one, such as one of Google's."""
    await must_be_writable(db, b.to)
    if _found(await db.one('select google_id from pl_calendar where id=$1', id))['google_id']:
        raise Problem(409, 'The events of a Google calendar stay in Google')
    moved = await db.run('update pl_event set calendar_id=$2, version=version+1, changed_at=now() where calendar_id=$1 and deleted_at is null', id, b.to)
    tell(db, events=True)
    return {'moved': moved}


# Events

class WhenBody(Exactly):
    """Dates for all-day events, the last day included; moments in time for the others."""
    all_day: bool
    start: str
    end: str
    time_zone: Zone


def _when(w: WhenBody) -> When:
    try:
        years = [int(text[:4]) for text in (w.start, w.end)]
        start, end = (day_of(w.start) * DAY, (day_of(w.end) + 1) * DAY) if w.all_day else (moment(w.start), moment(w.end))
    except ValueError:
        years = []
    if not years or not 1000 <= min(years) <= max(years) <= 8999:
        raise ValueError('Enter a valid date and time')
    if end < start or (w.all_day and end == start):
        raise ValueError('The end must be after the start')
    if end - start > 366 * DAY:
        raise ValueError('An event can last a year at most')
    return When(w.all_day, start, end, w.time_zone)


class Event(Exactly):
    calendar_id: Number
    title: line(500, 'That title is too long')
    notes: maybe_words(8000) = None
    location: maybe_words(1000) = None
    when: Annotated[WhenBody, AfterValidator(_when)]
    rule: Repeat | None = None
    color: whole(1, 11) | None = None
    busy: bool = True
    reminders: Reminders | None = None


def _is_origin(text: str) -> bool:
    try:
        return start_of(text) is not None and len(text) in (10, 20)
    except ValueError:
        return False


#: Which occurrence of a series is meant: its planned start.
Origin = Annotated[str, rule(_is_origin, 'Enter a valid date')]


class EventChange(part_of(Event)):
    origin: Origin | None = None
    scope: Scope = 'all'


@router.get('/events')
async def list_events(first: Annotated[Day, Query(alias='from')], last: Annotated[Day, Query(alias='to')], zone: Zone, db: Db):
    if not 0 <= day_of(last) - day_of(first) <= 400:
        raise Problem(400, 'Choose a shorter time')
    return await between(db, first, last, zone)


@router.get('/days')
async def list_days(last: Annotated[Day, Query(alias='to')], db: Db, first: Annotated[Day | None, Query(alias='from')] = None):
    """What PA's other apps have, such as card payments that are due."""
    return await entries(db, first, last)


@router.get('/search')
async def find(q: words(100), db: Db):
    events, tasks, found = await asyncio.gather(search(db, q), search_tasks(db, q), notes.search_notes(db, q))
    return {'events': events, 'tasks': tasks, 'notes': found}


@router.post('/events', status_code=201)
async def new_event(b: Event, db: Db):
    done = await create_event(db, dict(b))
    tell(db, events=True)
    return done


@router.patch('/events/{id}')
async def change(id: Id, b: EventChange, db: Db):
    done = await change_event(db, id, b.origin, b.scope, {name: v for name, v in sent(b).items() if name not in ('origin', 'scope')})
    tell(db, events=True)
    return done


@router.delete('/events/{id}')
async def remove(id: Id, db: Db, origin: Origin | None = None, scope: Scope = 'all'):
    done = await remove_event(db, id, origin, scope)
    tell(db, events=True)
    await sweep(db)
    return done


class Undo(Body):
    undo: str


@router.post('/undo')
async def undo(b: Undo, db: Db):
    await take_back(db, b.undo)
    tell(db, meta=True, events=True)
    return OK
