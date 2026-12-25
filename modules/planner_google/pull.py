"""Brings what is in Google into PA."""

import json
import logging
import time
from collections import defaultdict
from dataclasses import dataclass
from urllib.parse import quote

from base.db import Database, Queries, Transaction
from modules.planner.events import Event, insert, put, read_events
from modules.planner.series import Series, comes_at, key_of, start_of
from modules.planner.zone import is_zone, moment

from .client import Google, GoogleError
from .convert import (
    Shared,
    calendar_from,
    columns_of,
    from_google,
    info_of,
    merge,
    occurrence_of,
    origin_of,
    planned_at,
    same,
    shared_of,
    time_from,
    time_in,
)

log = logging.getLogger('pa.google')


@dataclass
class Linked:
    """A calendar of Google's that PA shows. google_id is None when it is only in PA."""
    id: int
    google_id: str | None
    zone: str | None
    sync_token: str | None
    writable: bool


def path_of(calendar: str, event: str | None = None) -> str:
    return f'/calendars/{quote(calendar, safe="")}/events' + ('' if event is None else f'/{quote(event, safe="")}')


# Calendars

def may_change(g: dict) -> bool:
    return g.get('accessRole') in ('owner', 'writer', 'writerWithoutPrivateAccess')


async def list_calendars(google: Google) -> list[dict]:
    every, page = [], None
    while True:
        said = await google.get('/users/me/calendarList', maxResults=250, showHidden=True, pageToken=page)
        every += [g for g in said.get('items', []) if not g.get('deleted')]
        if not (page := said.get('nextPageToken')):
            return every


async def pull_calendars(db: Database, google: Google, email: str | None) -> bool:
    """Reads the account's calendars and keeps PA's in step with them. Says whether anything changed."""
    every = await list_calendars(google)
    primary = next((g for g in every if g.get('primary')), None)
    if not primary:
        raise GoogleError('refused', 'This Google account has no calendar')
    if email and primary['id'] != email:
        raise GoogleError('refused', f'This is another account than {email}')
    async with db.transaction() as t:
        # Whatever is ticked in Google comes along. After that, PA's own switches decide.
        shown = {r['google_id']: r['sync'] for r in await t.rows('select google_id, sync from pl_google_calendar')}
        for g in every:
            if g['id'] not in shown:
                shown[g['id']] = bool(g.get('primary') or (g.get('selected') and not g.get('hidden')))
                await t.run('insert into pl_google_calendar values ($1,$2)', g['id'], shown[g['id']])
        have = {r['google_id']: r for r in await t.rows('select * from pl_calendar where google_id is not null')}
        changed = False
        for g in sorted((g for g in every if shown[g['id']]), key=lambda g: not g.get('primary')):
            now, row = calendar_from(g), have.pop(g['id'], None)
            more = {'writable': may_change(g), 'zone': g['timeZone'] if is_zone(g.get('timeZone') or '') else 'UTC'}
            if row is None:
                values = now | more | {'google_id': g['id'], 'google_base': now}
                await t.run(f'insert into pl_calendar({",".join(values)}) values ({",".join(f"${n}" for n in range(1, len(values) + 1))})', *values.values())
                changed = True
                continue
            # A name or colour chosen in PA stays, until Google has a new one.
            was = row['google_base']
            values = {name: row[name] if now[name] == was[name] else now[name] for name in now} | more | {'google_base': now}
            if any(row[name] != v for name, v in values.items()):
                await t.run(f'update pl_calendar set {", ".join(f"{name}=${n}" for n, name in enumerate(values, 2))} where id=$1', row['id'], *values.values())
                changed = True
        if have:  # no longer in the account, or switched off
            await t.run('delete from pl_calendar where id = any($1)', [r['id'] for r in have.values()])
            changed = True
        if not email:  # The first time: from now on, new events go to Google. A calendar that was never used only gets in the way.
            mine = await t.value('select id from pl_calendar where google_id=$1', primary['id'])
            await t.run('delete from pl_calendar k where google_id is null and not exists (select 1 from pl_event where calendar_id=k.id)')
            if mine:
                await t.run("insert into pl_setting values ('default_calendar',$1) on conflict (key) do update set value=excluded.value", json.dumps(mine))
        await t.run('update pl_google set email=$1, listed_at=now()', primary['id'])
    return changed


# Events

def _wanted(g: dict) -> bool:
    """Where you work is not an event, and neither is something without a time."""
    return g.get('eventType') != 'workingLocation' and (g.get('status') == 'cancelled' or time_in(g.get('start')) is not None)


async def _list_events(google: Google, calendar: str, **query) -> tuple[dict[str, dict], str | None]:
    """Events by their ids, and what to ask with for later changes."""
    found, page = {}, None
    while True:
        said = await google.get(path_of(calendar), maxResults=2500, pageToken=page, **query)
        found |= {g['id']: g for g in said.get('items', []) if _wanted(g)}
        if not (page := said.get('nextPageToken')):
            return found, said.get('nextSyncToken')


async def pull(db: Database, google: Google, cal: Linked) -> bool:
    """Fetches what is new in one calendar and takes it over. Says whether anything changed."""
    whole = cal.sync_token is None
    if not whole:
        try:
            items, token = await _list_events(google, cal.google_id, syncToken=cal.sync_token)
        except GoogleError as e:
            if e.problem not in ('gone', 'refused'):
                raise
            whole = True  # Google no longer remembers what we had: compare everything
    if whole:
        items, token = await _list_events(google, cal.google_id)
    # When a series moved in Google, its changed occurrences may be gone without a word, and one that is new here may have
    # some already. Look at all of it.
    series: dict[str, set[str]] = {}
    if not whole and items:
        rows = {r.google_id: r for r in await read_events(db, 'where google_home=$1 and google_id = any($2) and series_id is null', cal.google_id, list(items))}
        for g in list(items.values()):
            r = rows.get(g['id'])
            was = r.google_base['time'] if r and r.google_base else None
            if g.get('status') == 'cancelled' or g.get('recurringEventId') or not g.get('iCalUID') or (r and g.get('etag') == r.google_etag):
                continue
            if not g.get('recurrence') and not (was and (was['rule'] or was['dates'])):
                continue
            if was and time_from(g, cal.zone) == was:
                continue
            full, _ = await _list_events(google, cal.google_id, iCalUID=g['iCalUID'], showDeleted=True)
            for x in full.values():
                if x['id'] not in items or items[x['id']].get('etag') == x.get('etag'):
                    items[x['id']] = x
            series[g['id']] = {x['id'] for x in full.values() if x.get('recurringEventId') == g['id']}
    async with db.transaction() as t:
        # Somebody may have switched this calendar off in the meantime.
        if not await t.one('select 1 from pl_calendar where id=$1 and google_id=$2 for update', cal.id, cal.google_id):
            return False
        changed, held = await take(t, cal, list(items.values()), whole, series)
        await t.run('update pl_calendar set sync_token=$2, synced_at=now() where id=$1', cal.id, cal.sync_token if held else token)
        return changed


def dirty(r: Event) -> bool:
    """Whether Google still has to hear of something."""
    return r.version != r.sent


#: What PA sent without hearing back, by Google's id. When Google turns out to have it, nobody else has changed anything.
unheard: dict[str, Shared] = {}


def comes_by(s: Series, origin: str) -> bool:
    """Whether a series falls on this time."""
    try:
        at = start_of(origin)
    except ValueError:
        return False
    return s.repeats and key_of(s.all_day, at) == origin and comes_at(s, at)


#: For a record that Google has no part in any more
NOTHING = {'google_id': None, 'google_home': None, 'google_etag': None, 'google_base': None}
_GONE = ', '.join(f'{name}=null' for name in NOTHING) + ', deleted_at=coalesce(deleted_at, now()), version=version+1, sent=version+1, changed_at=now()'


async def bury(t: Queries, r: Event):
    """Gone in Google, so gone here."""
    await t.run(f'update pl_event set {_GONE}, google_error=null where id=$1', r.id)


async def _bury_with_all(t: Queries, r: Event):
    await bury(t, r)
    await t.run(f'update pl_event set {_GONE} where series_id=$1', r.id)


class _Taking:
    """Takes events over as they are in Google now."""

    def __init__(self, t: Transaction, cal: Linked, rows: list[Event], loose: list[Event]):
        self.t, self.cal = t, cal
        self.by_id = {r.google_id: r for r in rows}
        self.by_origin = {(r.series_id, r.origin): r for r in [*(r for r in rows if r.series_id is not None and r.deleted_at is None), *loose]}
        self.changed = self.held = False

    async def each(self, items: list[dict], run):
        """One that PA stumbles over is left out, so that all the others still arrive."""
        for g in items:
            try:
                async with self.t.part():
                    await run(g)
            except Exception:
                log.exception('left out event %s', g.get('id'))

    async def write(self, g: dict, row: Event | None, there: Shared, planned: Shared | None = None, origin: str | None = None, place: dict | None = None):
        """For an occurrence. `planned`: what it was like before anybody changed it. `origin`: its planned start in Google.
        `place`: its series and its planned start here."""
        more = place or {}
        google = {'google_id': g['id'], 'google_home': self.cal.google_id, 'google_etag': g.get('etag'), 'google_info': info_of(g), 'google_error': None,
                  'google_base': there | {'origin': origin} if origin else there}
        now = time.time_ns() // 1_000_000
        if row is None:
            fresh = {'calendar_id': self.cal.id, 'version': 1, 'sent': 1} | columns_of(there, self.cal.zone) | google | more
            self.by_id[g['id']] = Event(id=await insert(self.t, fresh), changed_at=now, **fresh)
            self.changed = True
            return
        here, own = shared_of(row), unheard.get(g['id'])
        mine = bool(own) and same(own, there)
        later = mine or row.changed_at > moment(g.get('updated') or '1970-01-01T00:00:00Z')
        if row.deleted_at is not None and dirty(row) and later:  # deleted here since: Google hears of it soon
            await put(self.t, row.id, google)
            return
        next_ = merge(here, there if mine else row.google_base or planned or there, there, later) if dirty(row) and row.deleted_at is None else there
        news = not same(next_, here) or row.deleted_at is not None
        columns, version = columns_of(next_, row.time_zone), row.version + news
        await put(self.t, row.id, google | more | (columns | {'deleted_at': None, 'changed_at': now} if news else {})
                  | {'version': version, 'sent': version if same(next_, there) else None})
        if news or row.google_info != google['google_info'] or row.google_error:
            self.changed = True
        for name, v in (columns | {'google_base': there, 'deleted_at': None, 'version': version}).items():
            setattr(row, name, v)

    async def master(self, g: dict):
        row = self.by_id.get(g['id'])
        if g.get('status') != 'cancelled':
            await self.write(g, row, from_google(g, self.cal.zone))
        elif row:
            await _bury_with_all(self.t, row)
            row.deleted_at = time.time_ns() // 1_000_000
            self.changed = True

    async def occurrence(self, g: dict):
        master, row = self.by_id.get(g['recurringEventId']), self.by_id.get(g['id'])
        if not master or master.series_id is not None:  # somebody shared a single occurrence of theirs
            if g.get('status') == 'cancelled':
                if row and row.deleted_at is None:
                    await bury(self.t, row)
                    self.changed = True
            elif not row or row.google_etag != g.get('etag'):
                await self.write(g, row, from_google(g, self.cal.zone))
            return
        if master.deleted_at is not None:
            self.held = self.held or dirty(master)
            return
        if 'originalStartTime' not in g:
            return
        origin = origin_of(g['originalStartTime'])
        planned = planned_at(master.google_base or shared_of(master), origin)
        known = row or self.by_origin.get((master.id, origin))
        if known and g.get('etag') and known.google_etag == g['etag']:
            return
        there = occurrence_of(g, self.cal.zone, planned)
        # When the series was moved here since, its occurrences have moved along. They stay where they are now.
        was = known.google_base.get('origin') if known and known.google_base else None
        moved = was is not None and known.origin != was and dirty(known)
        if known and known.origin != origin and not moved:
            other = self.by_origin.get((master.id, origin))
            if other and other.id != known.id:
                await bury(self.t, other)
        await self.write(g, known, there, planned, origin, {'series_id': master.id, 'origin': known.origin if moved else origin})


async def take(t: Transaction, cal: Linked, items: list[dict], whole: bool = False, series: dict[str, set[str]] | None = None) -> tuple[bool, bool]:
    """Takes these events over. `whole`: these are all there are. `series`: these are all the changed occurrences of some series.

    Says whether anything changed, and whether something has to wait, because its series was deleted here and that can
    still be undone. Google has to tell it again then."""
    series = series or {}
    ids = list({name for g in items for name in (g['id'], g.get('recurringEventId')) if name})
    rows = await read_events(t, '''where google_home=$1 and ($2 or google_id = any($3)
        or series_id in (select id from pl_event where google_home=$1 and google_id = any($3))) for update''', cal.google_id, whole, ids)
    # Occurrences changed here that Google has not heard of yet
    loose = await read_events(t, 'where series_id = any($1) and google_id is null and deleted_at is null for update', [r.id for r in rows if r.series_id is None])
    it = _Taking(t, cal, rows, loose)
    gone = {g['id'] for g in items if g.get('status') == 'cancelled' and not g.get('recurringEventId')}

    def known(g: dict) -> bool:
        return g.get('status') != 'cancelled' and bool(g.get('etag')) and g['id'] in it.by_id and it.by_id[g['id']].google_etag == g['etag']
    await it.each([g for g in items if not g.get('recurringEventId') and not known(g)], it.master)
    await it.each([g for g in items if g.get('recurringEventId') and g['recurringEventId'] not in gone], it.occurrence)

    # Changed here, but the series no longer comes by at that time
    loose_of = defaultdict(list)
    for k in loose:
        loose_of[k.series_id].append(k)
    for m in rows:
        if m.series_id is None and m.deleted_at is None:
            for k in loose_of[m.id]:
                if not comes_by(m.series, k.origin):
                    await bury(t, k)
                    it.changed = True
    # What is not in a complete list is gone.
    seen, masters = {g['id'] for g in items}, {r.id: r for r in rows if r.series_id is None}
    for r in rows:
        if r.deleted_at is not None or not r.google_base:
            continue
        master = masters.get(r.series_id)
        complete = seen if whole else series.get(master.google_id) if master else None
        if complete is None or r.google_id in complete:
            continue
        if master and dirty(r) and comes_by(master.series, r.origin):  # changed here since: it goes there again
            await put(t, r.id, {'google_base': r.google_base | {'unsure': True}})
            continue
        await _bury_with_all(t, r)
        it.changed = True
    return it.changed, it.held
