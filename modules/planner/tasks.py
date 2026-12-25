"""Tasks with their steps, in lists."""

from datetime import UTC, datetime

from base.db import Database, Queries, Transaction, with_words
from base.web import Problem

from .repeat import next_due, pin_rule
from .undo import undoable

_FIELDS = ('list_id', 'parent_id', 'title', 'notes', 'due', 'due_time', 'minutes', 'priority', 'rule', 'reminders', 'position')
_COLUMNS = ("t.id, t.list_id, t.parent_id, t.title, t.notes, t.due, to_char(t.due_time, 'HH24:MI') due_time, t.minutes, t.priority, t.rule, "
            't.reminders, t.done_at, t.position')


# Reading

async def _read(db: Database, which: str, *given) -> list[dict]:
    """Tasks as `which` chooses and orders them, each followed by its steps."""
    return await db.rows(f'''with top as (select id, row_number() over () n from (select id from pl_task t where deleted_at is null and parent_id is null and {which}) chosen)
        select {_COLUMNS} from pl_task t join top on top.id = coalesce(t.parent_id, t.id) where t.deleted_at is null
        order by top.n, t.parent_id is not null, t.position, t.id''', *given)


async def read_tasks(db: Database, open: bool = False, first: str | None = None, last: str | None = None, since: str | None = None) -> list[dict]:
    """`open`: everything still to do. `first`, `last`: whatever is due on these days. `since`: what was finished from then on."""
    return await _read(db, '''(($1::boolean and done_at is null) or due between $2::date and $3::date or done_at >= $4::timestamptz)
        order by position, id''', open, first, last, since)


async def finished(db: Database, list_id: int | None, limit: int) -> list[dict]:
    """Latest first."""
    return await _read(db, 'done_at is not null and ($1::int is null or list_id=$1) order by done_at desc, id desc limit $2', list_id, limit)


async def lists(db: Database) -> list[dict]:
    return await db.rows('''select l.id, l.name, l.color, count(t.id) open from pl_list l
        left join pl_task t on t.list_id=l.id and t.deleted_at is null and t.done_at is null and t.parent_id is null group by l.id order by l.id''')


async def search_tasks(db: Database, text: str, limit: int = 30) -> list[dict]:
    """Tasks with these words, also in their steps: what is still to do first."""
    return await _read(db, '''concat_ws(' ', title, notes, (select string_agg(s.title, ' ') from pl_task s where s.parent_id=t.id and s.deleted_at is null)) ilike all($1)
        order by done_at is not null, done_at desc, due nulls last, id limit $2''', with_words(text), limit)


# Writing: always inside one transaction

async def _one(t: Transaction, id: int) -> dict:
    found = await t.one(f'select {_COLUMNS} from pl_task t where id=$1 and deleted_at is null for update', id)
    if not found:
        raise Problem(404, 'This task no longer exists')
    return found


async def _steps_of(t: Transaction, id: int) -> list[dict]:
    return await t.rows(f'select {_COLUMNS} from pl_task t where parent_id=$1 and deleted_at is null order by position, id', id)


async def _insert(t: Transaction, values: dict) -> int:
    places = ','.join(f'${n}' for n in range(1, len(values) + 1))
    return await t.value(f'insert into pl_task({",".join(values)}) values ({places}) returning id', *values.values())


async def _save(t: Transaction, id: int, values: dict):
    changes = ''.join(f'{name}=${n}, ' for n, name in enumerate(values, 2))
    await t.run(f'update pl_task set {changes}version=version+1, changed_at=now() where id=$1', id, *values.values())


def _tidy(task: dict) -> dict:
    """Without a day there is no time and nothing to repeat."""
    if task['due'] is None:
        return task | {'due_time': None, 'rule': None}
    return task | {'rule': task['rule'] and pin_rule(task['rule'], task['due'])}


async def _must_exist(db: Queries, list_id: int):
    if not await db.one('select 1 from pl_list where id=$1', list_id):
        raise Problem(404, 'That list no longer exists')


async def _set_steps(t: Transaction, id: int, list_id: int, wanted: list[dict]) -> list[int]:
    """Makes the steps of a task what they should be, and returns the ids of the new ones. `wanted`: title, done and,
    unless it is new, id."""
    have = {s['id']: s for s in await _steps_of(t, id)}
    now = datetime.now(UTC)
    for old in have.keys() - {w['id'] for w in wanted}:
        await _save(t, old, {'deleted_at': now})
    made = []
    for position, w in enumerate(wanted):
        was = have.get(w['id'])
        values = {'title': w['title'], 'position': position, 'done_at': ((was and was['done_at']) or now) if w['done'] else None}
        if was:
            await _save(t, was['id'], values)
        else:
            made.append(await _insert(t, {'list_id': list_id, 'parent_id': id} | values))
    return made


async def create_task(db: Database, task: dict, steps: list[dict]) -> dict:
    async def run(t: Transaction) -> list[int]:
        values = dict(task)
        if values['parent_id'] is not None:
            parent = await _one(t, values['parent_id'])
            if parent['parent_id'] is not None or steps:
                raise Problem(400, 'A step cannot have steps of its own')
            values['list_id'] = parent['list_id']
        await _must_exist(t, values['list_id'])
        position = await t.value('select coalesce(max(position), 0) + 1 from pl_task where parent_id is not distinct from $1 and deleted_at is null', values['parent_id'])
        id = await _insert(t, _tidy(values) | {'position': position})
        await _set_steps(t, id, values['list_id'], steps)
        return [id]
    return await undoable(db, 'task', [], run)


async def change_task(db: Database, id: int, change: dict, steps: list[dict] | None) -> dict:
    async def run(t: Transaction) -> list[int]:
        was = await _one(t, id)
        list_id = change.get('list_id', was['list_id'])
        if list_id != was['list_id']:
            await _must_exist(t, list_id)
            for s in await _steps_of(t, id):
                await _save(t, s['id'], {'list_id': list_id})
        now = _tidy(was | change)
        await _save(t, id, change | {name: now[name] for name in ('due', 'due_time', 'rule')})
        return [] if steps is None else await _set_steps(t, id, list_id, steps)
    return await undoable(db, 'task', [id], run)


async def move_tasks(db: Database, ids: list[int], due: str) -> dict:
    """Several tasks to one day. Those that are gone or done by now are left out."""
    async def run(t: Transaction) -> list[int]:
        for r in await t.rows('select id from pl_task where id = any($1) and deleted_at is null and done_at is null', ids):
            await _save(t, r['id'], {'due': due})
        return []
    return await undoable(db, 'task', ids, run)


async def finish_task(db: Database, id: int, done: bool, today: str) -> dict:
    """Ticking off a task finishes its steps too, and adds the next one if it repeats. `next` is the day of that one."""
    coming: str | None = None

    async def run(t: Transaction) -> list[int]:
        nonlocal coming
        task = await _one(t, id)
        if done == bool(task['done_at']):
            return []
        steps = await _steps_of(t, id)
        if not done:
            for s in steps:
                if s['done_at'] == task['done_at']:  # only the steps that were finished together with it come back
                    await _save(t, s['id'], {'done_at': None})
            await _save(t, id, {'done_at': None})
            return []
        now = datetime.now(UTC)
        await _save(t, id, {'done_at': now})
        for s in steps:
            if not s['done_at']:
                await _save(t, s['id'], {'done_at': now})
        after = next_due(task['rule'], task['due'], today) if task['rule'] and task['due'] else None
        if not after:
            return []
        coming, rule = after
        made = await _insert(t, {name: task[name] for name in _FIELDS} | {'due': coming, 'rule': rule})
        for s in steps:
            await _insert(t, {name: s[name] for name in _FIELDS} | {'parent_id': made})
        return [made]
    return await undoable(db, 'task', [id], run) | {'next': coming}


async def place_task(db: Database, id: int, list_id: int, before: int | None) -> dict:
    """Puts a task in a list, before another one or at the end."""
    async def run(t: Transaction) -> list[int]:
        await _must_exist(t, list_id)
        task = await _one(t, id)
        others = await t.rows('''select id, position from pl_task where list_id=$1 and deleted_at is null and parent_id is not distinct from $2
            and id<>$3 and done_at is null order by position, id''', list_id, task['parent_id'], id)
        at = len(others) if before is None else next((n for n, r in enumerate(others) if r['id'] == before), None)
        if at is None:
            raise Problem(409, 'The list has changed in the meantime')
        low = others[at - 1]['position'] if at > 0 else None
        high = others[at]['position'] if at < len(others) else None
        if low is None:
            position = (1 if high is None else high) - 1
        else:
            position = low + 1 if high is None else (low + high) / 2
        if position in (low, high):  # no room left between the two: number the list afresh
            for n, r in enumerate(others):
                await t.run('update pl_task set position=$2 where id=$1', r['id'], n if n < at else n + 1)
            position = at
        if list_id != task['list_id']:
            for s in await _steps_of(t, id):
                await _save(t, s['id'], {'list_id': list_id})
        await _save(t, id, {'list_id': list_id, 'position': position})
        return []
    return await undoable(db, 'task', [id], run)


async def remove_task(db: Database, id: int) -> dict:
    async def run(t: Transaction) -> list[int]:
        await _one(t, id)
        await t.run('update pl_task set deleted_at=now(), version=version+1, changed_at=now() where (id=$1 or parent_id=$1) and deleted_at is null', id)
        return []
    return await undoable(db, 'task', [id], run)
