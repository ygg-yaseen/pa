"""Events: what happens on some days, and changing it."""

import time
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Literal

from base.db import Database, Queries, Transaction, with_words
from base.web import Problem

from .calls import call_in
from .days import date_of, day_of
from .series import Series, When, align, comes_at, for_reading, for_storing, key_of, last_end, move_series, occurrences, once, split_series, start_of
from .undo import undoable
from .zone import DAY, instant, iso, ms

type Scope = Literal['one', 'following', 'all']

CONTENT = ('title', 'notes', 'location', 'color', 'busy', 'reminders')
#: Of somebody else's event, only what concerns nobody but you can be changed.
YOURS = ('color', 'reminders', 'busy')


@dataclass
class Event:
    """A record of pl_event. A changed or cancelled occurrence of a series has one of its own. Moments are in milliseconds."""
    id: int
    calendar_id: int
    all_day: bool
    starts: int
    ends: int
    time_zone: str
    series_id: int | None = None
    origin: str | None = None
    cancelled: bool = False
    title: str = ''
    notes: str | None = None
    location: str | None = None
    rule: str | None = None
    dates: list[str] = field(default_factory=list)
    over_at: int | None = None
    color: int | None = None
    busy: bool = True
    reminders: list[int] | None = None
    version: int = 1
    deleted_at: int | None = None
    created_at: int = 0
    changed_at: int = 0
    # What another calendar knows about it, kept by the module that is in touch with it
    google_id: str | None = None
    google_home: str | None = None
    google_etag: str | None = None
    google_base: dict | None = None
    google_info: dict | None = None
    google_error: str | None = None
    sent: int | None = None

    @property
    def series(self) -> Series:
        return Series(self.all_day, self.starts, self.ends, self.time_zone, self.rule, tuple(self.dates))

    @property
    def content(self) -> dict:
        return {name: getattr(self, name) for name in CONTENT}

    @property
    def locked(self) -> bool:
        """Somebody else's event, or one that Google makes itself."""
        return bool(self.google_info and self.google_info.get('locked'))


async def read_events(db: Queries, query: str, *given) -> list[Event]:
    """`query`: what follows "select * from pl_event"."""
    rows = await db.rows(f'select * from pl_event {query}', *given)
    return [Event(**{name: ms(v) if isinstance(v, datetime) else v for name, v in r.items()}) for r in rows]


#: Nothing is certainly over later than this.
_FOR_EVER = day_of('9000-01-01') * DAY


def timing(s: Series) -> dict:
    """The columns that say when an event is."""
    over = last_end(s)
    return {'all_day': s.all_day, 'starts': s.start, 'ends': s.end, 'time_zone': s.zone, 'rule': s.rule, 'dates': list(s.dates),
            'over_at': over if over is not None and over < _FOR_EVER else None}


# Reading

def item_of(r: Event, start: int, end: int, master: Event | None = None) -> dict:
    """An event as a calendar shows it. A series gives one for every time it happens."""
    master = master or r
    s = master.series
    info = master.google_info if r.google_info is None else r.google_info
    item = {
        'event': master.id, 'origin': (r.origin or key_of(s.all_day, start)) if s.repeats else None, 'calendar_id': r.calendar_id, **r.content,
        # Dates for all-day events, the last day included; moments in time for the others.
        'all_day': r.all_day,
        'start': date_of(start // DAY) if r.all_day else iso(start),
        'end': date_of(max(start, end - DAY) // DAY) if r.all_day else iso(end),
        'time_zone': r.time_zone, 'rule': for_reading(s, s.rule), 'repeats': s.repeats, 'changed': r is not master,
        # What only Google knows, and why it did not take the last change
        'google': None if info is None else {name: info[name] for name in ('link', 'locked', 'answer', 'guests') if name in info},
        'refused': r.google_error or master.google_error,
    }
    if call := (info or {}).get('call') or call_in(r.location, r.notes):
        item['call'] = call  # where to join it by video
    return item


def _in_order(item: dict) -> tuple:
    return start_of(item['start']), -start_of(item['end']), item['event']


def _unchanged(master: Event, own: list[Event], since: int, until: int) -> list[int]:
    """The planned starts of the occurrences that have no record of their own."""
    taken = {k.origin for k in own}
    return [at for at in occurrences(master.series, since, until) if key_of(master.all_day, at) not in taken]


async def _changed_of(db: Queries, ids: Iterable[int]) -> dict[int, list[Event]]:
    """The changed occurrences of some series."""
    out = defaultdict(list)
    if ids := list(ids):
        for k in await read_events(db, 'where series_id = any($1) and deleted_at is null', ids):
            out[k.series_id].append(k)
    return out


async def between(db: Database, first: str, last: str, zone: str) -> list[dict]:
    """Everything that happens on these days, both included, for a reader in `zone`."""
    days = day_of(first) * DAY, (day_of(last) + 1) * DAY
    times = instant(days[0], zone), instant(days[1], zone)
    masters = await read_events(db, '''where series_id is null and deleted_at is null and ((starts < $2 and (over_at is null or over_at >= $1))
        or id in (select series_id from pl_event where series_id is not null and deleted_at is null and starts < $2 and over_at >= $1))''',
                                iso(days[0] - DAY), iso(days[1] + DAY))
    changed = await _changed_of(db, (m.id for m in masters if m.series.repeats))

    def shown(r: Event) -> bool:
        since, until = days if r.all_day else times  # all-day events have no time zone
        return r.starts < until and (r.ends > since or r.starts >= since)
    items = []
    for m in masters:
        if not m.series.repeats:
            items += [item_of(m, m.starts, m.ends)] if shown(m) else []
            continue
        own, length = changed[m.id], m.ends - m.starts
        items += [item_of(m, at, at + length) for at in _unchanged(m, own, *(days if m.all_day else times))]
        items += [item_of(k, k.starts, k.ends, m) for k in own if not k.cancelled and shown(k)]
    return sorted(items, key=_in_order)


async def search(db: Database, text: str, limit: int = 50) -> list[dict]:
    """Events with these words: what comes next first, then what is over, latest first. A series is listed once."""
    found = await read_events(db, '''where deleted_at is null and not cancelled and (title || ' ' || coalesce(location,'') || ' ' || coalesce(notes,'')) ilike all($1)
        order by starts desc limit 500''', with_words(text))
    masters = {r.id: r for r in found if r.series_id is None}
    masters |= {r.id: r for r in await read_events(db, 'where id = any($1)', [r.series_id for r in found if r.series_id is not None and r.series_id not in masters])}
    changed = await _changed_of(db, masters)
    now = time.time_ns() // 1_000_000

    def nearest(m: Event) -> int | None:
        own = changed[m.id]
        for days in (400, 8000):
            if coming := _unchanged(m, own, now, now + days * DAY):
                return coming[0]
        return next(reversed(_unchanged(m, own, m.starts, now)), None)
    items = []
    for r in found:
        if r.series_id is not None:
            items += [item_of(r, r.starts, r.ends, masters[r.series_id])] if r.series_id in masters else []
        elif not r.series.repeats:
            items.append(item_of(r, r.starts, r.ends))
        elif (at := nearest(r)) is not None:
            items.append(item_of(r, at, at + r.ends - r.starts))
    soon, over = [], []
    for i in sorted(items, key=_in_order):
        (soon if start_of(i['end']) >= now - DAY else over).append(i)
    return [*soon, *reversed(over)][:limit]


# Writing: always inside one transaction

_MOMENTS = ('starts', 'ends', 'over_at', 'deleted_at', 'changed_at')


def _columns(values: dict) -> dict:
    return {name: iso(v) if name in _MOMENTS and isinstance(v, int) else v for name, v in values.items()}


async def insert(t: Queries, values: dict) -> int:
    values = _columns(values)
    places = ','.join(f'${n}' for n in range(1, len(values) + 1))
    return await t.value(f'insert into pl_event({",".join(values)}) values ({places}) returning id', *values.values())


async def put(t: Queries, id: int, values: dict, also: str = ''):
    """Writes these columns and nothing else."""
    values = _columns(values)
    await t.run(f'update pl_event set {", ".join(f"{name}=${n}" for n, name in enumerate(values, 2))}{also} where id=$1', id, *values.values())


async def _save(t: Queries, id: int, values: dict):
    await put(t, id, values, ', version=version+1, changed_at=now()')


async def _bury(t: Queries, id: int):
    """Deleted events stay for a moment, so that deleting can be undone."""
    await t.run('update pl_event set deleted_at=now(), version=version+1, changed_at=now() where (id=$1 or series_id=$1) and deleted_at is null', id)


async def must_be_writable(db: Queries, calendar: int):
    found = await db.one('select writable from pl_calendar where id=$1', calendar)
    if not found:
        raise Problem(404, 'That calendar no longer exists')
    if not found['writable']:
        raise Problem(403, 'This calendar can only be read')


async def _create(t: Transaction, input: dict) -> int:
    await must_be_writable(t, input['calendar_id'])
    when = input['when']
    return await insert(t, {name: v for name, v in input.items() if name not in ('when', 'rule')}
                        | timing(align(replace(once(when), rule=for_storing(when, input['rule'])))))


@dataclass
class _Opened:
    master: Event  # the series, or the single event
    series: Series
    at: int  # the planned start of the occurrence that is meant
    seen: When  # and how it is now
    own: Event | None  # its record, if it has one
    changed: list[Event]  # every changed occurrence


async def _open(t: Transaction, id: int, origin: str | None) -> _Opened:
    master = next(iter(await read_events(t, 'where id=$1 and series_id is null and deleted_at is null for update', id)), None)
    if not master:
        raise Problem(404, 'This event no longer exists')
    await must_be_writable(t, master.calendar_id)
    s = master.series
    if not s.repeats:
        return _Opened(master, s, s.start, s, None, [])
    changed = (await _changed_of(t, [id]))[id]
    own = next((k for k in changed if k.origin == origin), None)
    at = None if origin is None else start_of(origin)
    if at is None or (own and own.cancelled) or key_of(s.all_day, at) != origin or not comes_at(s, at):
        raise Problem(404, 'This event has changed in the meantime. Please open it again.')
    return _Opened(master, s, at, own.series if own else When(s.all_day, at, at + s.length, s.zone), own, changed)


def _began_before(o: _Opened) -> bool:
    """Whether anything of the series is left to see before this occurrence."""
    gone = {k.origin for k in o.changed if k.cancelled}
    return any(at < o.at and key_of(o.series.all_day, at) not in gone for at in occurrences(o.series, o.series.start, o.at))


async def _change_all(t: Transaction, id: int, origin: str | None, input: dict):
    """Applies a change to a whole series, as seen from one of its occurrences."""
    o = await _open(t, id, origin)
    s = o.series
    content = {name: v for name, v in input.items() if name in CONTENT}
    place = {name: v for name, v in input.items() if name == 'calendar_id'}
    when, rule, another_rule = input.get('when'), input.get('rule'), 'rule' in input
    then = when or o.seen
    if not s.repeats or (another_rule and rule is None):  # a single event, or a series that stops repeating and keeps only this one
        await _save(t, id, place | (o.own.content if o.own else {}) | content | timing(align(replace(once(then), rule=for_storing(then, rule)))))
        for k in o.changed:
            await _bury(t, k.id)
        return
    series, follow = move_series(s, o.seen, when) if when else (s, lambda at: at)
    if another_rule:
        series = align(replace(series, rule=for_storing(series, rule)))
    await _save(t, id, place | content | timing(series))

    # Changed occurrences keep what was changed about them and follow in everything else.
    later = []
    for k in o.changed:
        old = start_of(k.origin)
        start = follow(old)
        if (when or another_rule) and not comes_at(series, start):
            await _bury(t, k.id)
            continue
        meant = k is o.own
        as_planned = k.starts == old and k.ends - k.starts == s.length and k.all_day == s.all_day
        values = dict(place)
        if when and (meant or as_planned):
            values |= timing(once(then if meant else When(series.all_day, start, start + series.length, series.zone)))
        values |= {name: v for name, v in content.items() if meant or getattr(k, name) == getattr(o.master, name)}
        key = key_of(series.all_day, start)
        if key != k.origin:
            values['origin'] = f'moving {k.id}'  # out of the way first, because two of them may change places
            later.append((k.id, key))
        if values:
            await _save(t, k.id, values)
    for own_id, key in later:
        await put(t, own_id, {'origin': key})


def _must_be_yours(o: _Opened, scope: Scope, input: dict):
    known = o.own if o.own and o.own.google_info is not None else o.master
    if not known.locked:
        return
    if any(name not in YOURS for name in input):
        raise Problem(403, 'Only the person who made this event can change it. You can change its colour and reminders.')
    if scope == 'following' and o.series.repeats:
        raise Problem(403, 'This works for one of these events or for all of them')


async def _change(t: Transaction, id: int, origin: str | None, scope: Scope, input: dict) -> list[int]:
    if 'calendar_id' in input:
        await must_be_writable(t, input['calendar_id'])
    o = await _open(t, id, origin)
    s, master = o.series, o.master
    _must_be_yours(o, scope, input)
    if not s.repeats or scope == 'all' or (scope == 'following' and not _began_before(o)):
        await _change_all(t, id, origin, input)
        return []

    if scope == 'one':
        if 'rule' in input or input.get('calendar_id', master.calendar_id) != master.calendar_id:
            raise Problem(400, 'This can only be changed for the whole series')
        values = {name: v for name, v in input.items() if name in CONTENT} | (timing(once(input['when'])) if 'when' in input else {})
        if o.own:
            await _save(t, o.own.id, values)
            return []
        return [await insert(t, {'calendar_id': master.calendar_id, 'series_id': id, 'origin': origin} | master.content | timing(once(o.seen)) | values)]

    before, after = split_series(s, o.at)
    await _save(t, id, timing(before))
    rest = await insert(t, {'calendar_id': master.calendar_id} | master.content | timing(after))
    for k in o.changed:
        if start_of(k.origin) >= o.at:
            await _bury(t, k.id)
            await insert(t, {'calendar_id': k.calendar_id, 'series_id': rest, 'origin': k.origin, 'cancelled': k.cancelled} | k.content | timing(k.series))
    await _change_all(t, rest, origin, input)
    return [rest]


async def _remove(t: Transaction, id: int, origin: str | None, scope: Scope) -> list[int]:
    o = await _open(t, id, origin)
    s, master = o.series, o.master
    _must_be_yours(o, scope, {})
    if not s.repeats or scope == 'all' or (scope == 'following' and not _began_before(o)):
        await _bury(t, id)
        return []
    if scope == 'following':
        await _save(t, id, timing(split_series(s, o.at)[0]))
        for k in o.changed:
            if start_of(k.origin) >= o.at:
                await _bury(t, k.id)
        return []
    over = last_end(s)
    gone = {k.origin for k in o.changed if k.cancelled} | {origin}
    if over is not None and all(key_of(s.all_day, at) in gone for at in occurrences(s, s.start, over)):  # it was the last one left
        await _bury(t, id)
        return []
    if o.own:
        await _save(t, o.own.id, {'cancelled': True})
        return []
    return [await insert(t, {'calendar_id': master.calendar_id, 'series_id': id, 'origin': origin, 'cancelled': True} | master.content | timing(once(o.seen)))]


async def create_event(db: Database, input: dict) -> dict:
    async def run(t):
        return [await _create(t, input)]
    return await undoable(db, 'event', [], run)


async def change_event(db: Database, id: int, origin: str | None, scope: Scope, input: dict) -> dict:
    return await undoable(db, 'event', [id], lambda t: _change(t, id, origin, scope, input))


async def remove_event(db: Database, id: int, origin: str | None, scope: Scope) -> dict:
    return await undoable(db, 'event', [id], lambda t: _remove(t, id, origin, scope))
