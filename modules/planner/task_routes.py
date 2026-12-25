"""Addresses of tasks and their lists."""

from typing import Annotated

from fastapi import Query
from pydantic import Field

from base.db import Database
from base.fields import Day, Id, maybe_words, part_of, sent, whole, words
from base.sessions import Db
from base.web import Body, Exactly, Problem, Router, rule

from .fields import Clock, Colour, Reminders, Repeat, today
from .live import tell
from .tasks import change_task, create_task, finish_task, finished, move_tasks, place_task, read_tasks, remove_task
from .undo import sweep
from .zone import moment, plain

router = Router()

OK = {'ok': True}
Number = whole(1, 2**31 - 1)
Title = words(1000, 'What needs doing?', 'That title is too long')
Minutes = Annotated[int, rule(lambda v: v >= 5, 'Five minutes at least'), rule(lambda v: v <= 1440, 'A day at most')]


def _changed(db: Database):
    tell(db, meta=True, events=True)  # the number of open tasks is part of the list


class Step(Exactly):
    id: Number | None = None
    title: Title
    done: bool = False


Steps = Annotated[list[Step], rule(lambda v: len(v) <= 100, 'A hundred steps at most')]


class Task(Exactly):
    list_id: Number | None = None
    title: Title
    notes: maybe_words(8000) = None
    due: Day | None = None
    due_time: Clock | None = None
    minutes: Minutes | None = None
    priority: whole(0, 3) = 0
    rule: Repeat | None = None
    reminders: Reminders | None = None
    steps: Steps = []


class NewTask(Task):
    parent_id: Number | None = None


TaskChange = part_of(Task)


def _steps(steps: list[Step]) -> list[dict]:
    return [s.model_dump() for s in steps]


def _moment(text: str) -> str:
    try:
        return plain(moment(text))
    except ValueError:
        raise Problem(400, 'Enter a valid time') from None


@router.get('/tasks')
async def list_tasks(db: Db, open: str = '', first: Annotated[Day | None, Query(alias='from')] = None,
                     last: Annotated[Day | None, Query(alias='to')] = None, since: str | None = None):
    return await read_tasks(db, open == '1', first, last, since and _moment(since))


@router.get('/tasks/finished')
async def list_finished(db: Db, list: int | None = None, limit: Annotated[int, Query(ge=1, le=2000)] = 50):
    return await finished(db, list, limit)


@router.post('/tasks', status_code=201)
async def new_task(b: NewTask, db: Db):
    values = {name: v for name, v in b if name != 'steps'}
    values['list_id'] = b.list_id or await db.value('select min(id) from pl_list')
    done = await create_task(db, values, _steps(b.steps))
    _changed(db)
    return done


class Move(Body):
    ids: Annotated[list[Number], Field(min_length=1, max_length=1000)]
    due: Day


@router.post('/tasks/move')
async def move(b: Move, db: Db):
    done = await move_tasks(db, b.ids, b.due)
    tell(db, events=True)
    return done


@router.patch('/tasks/{id}')
async def change(id: Id, b: TaskChange, db: Db):
    values = sent(b)
    steps = values.pop('steps', None)
    done = await change_task(db, id, values, None if steps is None else _steps(steps))
    _changed(db)
    return done


class Done(Body):
    done: bool
    today: Day | None = None


@router.post('/tasks/{id}/done')
async def finish(id: Id, b: Done, db: Db):
    done = await finish_task(db, id, b.done, b.today or today())
    _changed(db)
    return done


class Place(Body):
    list_id: Number
    before: Number | None


@router.post('/tasks/{id}/place')
async def place(id: Id, b: Place, db: Db):
    done = await place_task(db, id, b.list_id, b.before)
    _changed(db)
    return done


@router.delete('/tasks/{id}')
async def remove(id: Id, db: Db):
    done = await remove_task(db, id)
    _changed(db)
    await sweep(db)
    return done


# Lists

class List(Exactly):
    name: words(100, 'Give the list a name')
    color: Colour


ListChange = part_of(List)


@router.post('/lists', status_code=201)
async def new_list(b: List, db: Db):
    made = await db.one('insert into pl_list(name,color) values ($1,$2) returning id', b.name, b.color)
    tell(db, meta=True)
    return made


@router.patch('/lists/{id}')
async def change_list(id: Id, b: ListChange, db: Db):
    if not sent(b):
        raise Problem(400, 'Nothing to change')
    if not await db.run('update pl_list set name=coalesce($2,name), color=coalesce($3,color) where id=$1', id, b.name, b.color):
        raise Problem(404, 'That list no longer exists')
    tell(db, meta=True)
    return OK


@router.delete('/lists/{id}')
async def delete_list(id: Id, db: Db):
    async with db.transaction() as t:
        lists = [r['id'] for r in await t.rows('select id from pl_list for update')]
        if lists == [id]:
            raise Problem(409, 'Keep at least one list')
        if not await t.run('delete from pl_list where id=$1', id):
            raise Problem(404, 'That list no longer exists')
    _changed(db)
    return OK
