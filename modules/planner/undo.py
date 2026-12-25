"""A change can be taken back for a short while. What that needs is kept in memory only."""

import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from base.crypto import token
from base.db import Database, Queries, Transaction
from base.web import Problem

UNDO_SECONDS = 30


@dataclass(frozen=True)
class Kind:
    """What belongs together: an event with its changed occurrences, a task with its steps."""
    table: str
    link: str
    columns: str


KINDS = {
    'event': Kind('pl_event', 'series_id', 'calendar_id, origin, cancelled, title, notes, location, all_day, starts, ends, time_zone, rule, dates, '
                                           'over_at, color, busy, reminders, deleted_at'),
    'task': Kind('pl_task', 'parent_id', 'list_id, parent_id, title, notes, due, due_time, minutes, priority, rule, reminders, done_at, position, deleted_at'),
}


@dataclass(frozen=True)
class _Undo:
    db: Database
    back: Callable[[], Awaitable[None]]
    until: float


_undos: dict[str, _Undo] = {}


async def undoable(db: Database, kind: str, ids: list[int], run: Callable[[Transaction], Awaitable[list[int]]]) -> dict:
    """Runs a change to records that are there already. `run` returns the ids of whatever it added."""
    k = KINDS[kind]

    async def state(t: Queries, ids: list[int]) -> str | None:
        """Is different whenever somebody has touched one of these records again."""
        return await t.value(f"select string_agg(id || ':' || version, ',' order by id) from {k.table} where id = any($1) or {k.link} = any($1)", ids)

    async with db.transaction() as t:
        before = await t.rows(f'select id, to_jsonb(t) was from {k.table} t where (id = any($1) or {k.link} = any($1)) and deleted_at is null for update', ids)
        made = await run(t)
        after = await state(t, [r['id'] for r in before] + made)

    async def back():
        async with db.transaction() as t:
            old = [r['id'] for r in before]
            if await state(t, old + made) != after:
                raise Problem(409, 'This has changed since, so it cannot be undone')
            await t.run(f'update {k.table} set deleted_at=now(), version=version+1, changed_at=now() where id = any($1) or {k.link} = any($1)', made)
            if kind == 'event':  # Take the planned starts out of the way first: two of them may have changed places.
                await t.run("update pl_event set origin='moving ' || id where id = any($1) and series_id is not null", old)
            for r in before:
                await t.run(f'update {k.table} set ({k.columns}) = (select {k.columns} from jsonb_populate_record(null::{k.table}, $2)), '
                            'version=version+1, changed_at=now() where id=$1', r['id'], r['was'])
    now = time.monotonic()
    for key in [key for key, u in _undos.items() if u.until < now]:
        del _undos[key]
    key = token()
    _undos[key] = _Undo(db, back, now + UNDO_SECONDS)
    return {'undo': key, 'id': (ids or made or [None])[0]}


async def take_back(db: Database, key: str):
    u = _undos.get(key)
    if u is None or u.db is not db or u.until < time.monotonic():
        raise Problem(410, 'It is too late to undo this')
    del _undos[key]
    await u.back()


async def sweep(db: Database):
    """Empties the bin, once nothing in it can be undone any more."""
    old = f"deleted_at < now() - {UNDO_SECONDS * 2} * interval '1 second'"
    await db.run(f'delete from pl_event where {old} and (google_id is null or sent = version)')  # Google has to hear of it first
    await db.run(f'delete from pl_task where {old}')
