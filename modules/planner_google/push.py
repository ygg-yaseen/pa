"""Sends what was changed in PA to Google."""

import logging
import secrets
import time
from collections.abc import Callable
from contextlib import asynccontextmanager

from base.db import Database
from modules.planner.events import YOURS, Event, insert, put, read_events
from modules.planner.undo import UNDO_SECONDS

from .client import Google, GoogleError
from .convert import FIELDS, Shared, columns_of, differs, from_google, info_of, occurrence_of, origin_of, planned_at, same, shared_of, to_google
from .pull import NOTHING, Linked, bury, comes_by, dirty, path_of, take, unheard

log = logging.getLogger('pa.google')

#: Guests are never mailed about what somebody does in PA.
QUIET = {'sendUpdates': 'none'}
#: Events that still have to go to Google, or leave it
_WAITING = '''from pl_event e join pl_calendar k on k.id=e.calendar_id
    where e.version is distinct from e.sent and (k.google_id is not null or e.google_id is not null)'''


def _still_to_undo(at: int) -> float:
    """Deleting can still be undone for a while. Until then Google does not hear of it. In seconds."""
    return max(0, at / 1000 + UNDO_SECONDS - time.time())


async def waiting(db: Database) -> int:
    return await db.value(f'select count(distinct coalesce(e.series_id, e.id)) {_WAITING}')


async def push(db: Database, google: Google, say: Callable[[int], None] = lambda left: None) -> tuple[int, float | None]:
    """Sends everything that is waiting. Tells how much, and in how many seconds something else will be ready."""
    await _hand_over(db)
    families = await db.rows(f'select distinct coalesce(e.series_id, e.id) id {_WAITING} order by 1')
    sent, next_ = 0, None
    for i, family in enumerate(families):
        if len(families) > 10 and i % 10 == 0:
            say(len(families) - i)
        wait = await _push_family(db, google, family['id'])
        if wait is None:
            sent += 1
        else:
            next_ = min(next_ or wait, wait)
    return sent, next_


async def _push_family(db: Database, google: Google, id: int) -> float | None:
    """Gives the seconds to wait when it is too early."""
    turn = 0
    while True:
        try:
            family = await _Family.read(db, google, id)
            return await family.send() if family else None  # it was removed a moment ago
        except GoogleError as e:
            if e.ends_round:
                raise
            again, said = e.problem == 'stale' and turn < 4, e.message  # it has been read again, so try with what is there now
        except Exception:
            again, said = turn < 1, 'PA could not send this change'
            if not again:
                log.exception('could not send event %s', id)
        if not again:
            break
        turn += 1
    # Google does not want this one, or PA stumbles over it. Say so, and go on with the others. What Google would not delete is still there.
    news = 'case when deleted_at is null or google_base is null then 0 else 1 end'
    await db.run(f'''update pl_event set google_error=$2, sent=version + {news}, version=version + {news}, deleted_at=case when google_base is null then deleted_at end
        where (id=$1 or series_id=$1) and version is distinct from sent''', id, said)
    return None


async def _hand_over(db: Database):
    """When an occurrence was changed, put back and changed again, the last record takes over the one Google knows."""
    async with db.transaction() as t:
        for r in await t.rows('''select o.id, o.version, n.id heir, o.google_id, o.google_home, o.google_etag, o.google_base, o.google_info
            from pl_event o join pl_event n on n.series_id=o.series_id and n.origin=o.origin and n.deleted_at is null and n.google_id is null
            where o.deleted_at is not null and o.google_id is not null and o.version is distinct from o.sent for update of o, n'''):
            await put(t, r['id'], NOTHING | {'sent': r['version']})
            await put(t, r['heir'], {name: v for name, v in r.items() if name.startswith('google_')} | {'sent': None})


@asynccontextmanager
async def _may_be_gone():
    """It is no problem when Google no longer has it."""
    try:
        yield
    except GoogleError as e:
        if e.problem != 'gone':
            raise


class _Family:
    """One event, or one series with its changed occurrences."""

    def __init__(self, db: Database, google: Google, cal: Linked, master: Event, kids: list[Event]):
        self.db, self.google, self.cal, self.home = db, google, cal, cal.google_id
        self.master, self.kids = master, kids
        self.here = shared_of(master)
        self.left: set[str] = set()  # what Google calls the occurrences that are no longer what they were

    @classmethod
    async def read(cls, db: Database, google: Google, id: int) -> '_Family | None':
        master = next(iter(await read_events(db, 'where id=$1', id)), None)
        kids = await read_events(db, 'where series_id=$1 order by id', id)
        cal = master and await db.one('select id, google_id, zone, sync_token, writable from pl_calendar where id=$1', master.calendar_id)
        return cls(db, google, Linked(**cal), master, kids) if cal else None

    async def send(self) -> float | None:
        m = self.master
        if m.deleted_at is not None or self.home is None:
            return await self._take_out()
        if m.google_id and m.google_home != self.home:
            await self._move()
        if not m.google_id or not m.google_base:
            await self._add()
        elif dirty(m):
            await self._change_master()
        await self._settle_old_names()
        waits = [await self._send_occurrence(k) for k in [k for k in self.kids if dirty(k)]]
        return min((w for w in waits if w), default=None)

    # Tools

    def _may(self, name: str) -> bool:
        """Whether PA may change this about it."""
        return not self.master.locked or name in YOURS

    async def _keep(self, r: Event, values: dict):
        await put(self.db, r.id, values)
        for name, v in values.items():
            setattr(r, name, v)

    async def _done(self, r: Event, **more):
        """Nothing to do in Google, or it is done."""
        await put(self.db, r.id, {'google_error': None} | more | {'sent': r.version})

    async def _noted(self, r: Event, g: dict, **more):
        """Notes what Google has now. The record counts as sent, unless somebody has changed it again since it was read."""
        async with self.db.transaction() as t:
            now = next(iter(await read_events(t, 'where id=$1 for update', r.id)), None)
            if not now:
                return
            there, clean = from_google(g, self.cal.zone), now.version == r.version
            if r.series_id is not None:
                there['time'] |= {'rule': None, 'dates': []}
            # Google may tidy what it gets, a title for example. Then PA shows the same.
            tidy = columns_of(there, now.time_zone) if clean and not same(there, shared_of(now)) else {}
            known = {'google_id': g['id'], 'google_etag': g.get('etag'), 'google_base': there if r.series_id is None else there | {'origin': r.origin}}
            await put(t, r.id, known | {'google_info': info_of(g), 'google_error': None} | tidy | ({'sent': now.version} if clean else {}) | more)
        for name, v in known.items():
            setattr(r, name, v)

    async def _patch(self, r: Event, body: dict, next_: Shared, checked: bool = True) -> dict:
        """`next_`: how it should look afterwards. Then PA knows its own change again, should the answer get lost."""
        unheard[r.google_id] = next_
        g = await self.google.send('PATCH', path_of(self.home, r.google_id), QUIET, body, r.google_etag if checked else None)
        unheard.pop(r.google_id, None)
        return g

    async def _delete(self, calendar: str, id: str):
        async with _may_be_gone():
            await self.google.send('DELETE', path_of(calendar, id), QUIET)

    async def _look(self, id: str) -> dict | None:
        async with _may_be_gone():
            return await self.google.get(path_of(self.home, id))

    async def _read_again(self, r: Event, e: GoogleError):
        """Takes over what Google has when it is newer than PA thought, then says "stale" so that the rest is tried again."""
        if e.problem != 'offline':
            unheard.pop(r.google_id, None)
        if e.problem not in ('stale', 'gone'):
            raise e
        g = await self._look(r.google_id)
        if not g and r.series_id is not None:
            await put(self.db, r.id, NOTHING | {'sent': None})  # the series has moved: look for it under another name
        else:
            async with self.db.transaction() as t:
                await take(t, self.cal, [g or {'id': r.google_id, 'status': 'cancelled'}])
        raise GoogleError('stale', 'This was changed in Google in the meantime')

    # The event or series itself

    async def _take_out(self) -> float | None:
        """It was deleted, or moved to a calendar that is only in PA."""
        m = self.master
        if m.google_id and dirty(m):  # otherwise it is Google that deleted it
            if wait := _still_to_undo(m.changed_at if m.deleted_at is None else m.deleted_at):
                return wait
            await self._delete(m.google_home, m.google_id)
        for r in (m, *self.kids):
            await self._done(r, **NOTHING, google_info=None)
        return None

    async def _move(self):
        """To another of the account's calendars. Where Google will not move an event, it is added there and taken away here."""
        m, start = self.master, self.master.google_home
        try:
            if not m.google_base:
                raise GoogleError('gone', 'Google may never have had this')
            g = await self.google.send('POST', f'{path_of(start, m.google_id)}/move', {'destination': self.home} | QUIET)
        except GoogleError as e:
            if e.ends_round:
                raise
            try:
                await self._delete(start, m.google_id)
            except GoogleError as e2:
                if e2.ends_round:
                    raise
            for r in (m, *self.kids):
                await self._keep(r, NOTHING | {'google_info': None, 'sent': None})
        else:
            await self._keep(m, {'google_home': self.home, 'google_etag': g.get('etag')})
            for k in self.kids:
                await self._keep(k, {'google_home': self.home if k.google_id else None, 'google_etag': None})

    async def _add(self):
        """PA chooses the id and keeps it first. If the answer gets lost, a second try finds the event instead of adding another."""
        m = self.master
        if not m.google_id:
            await self._keep(m, {'google_id': secrets.token_hex(16), 'google_home': self.home})
        unheard[m.google_id] = self.here
        try:
            g = await self.google.send('POST', path_of(self.home), QUIET, {'id': m.google_id} | to_google(self.here, FIELDS, change=False))
        except GoogleError as e:
            if e.problem != 'exists':
                raise
            g = await self.google.get(path_of(self.home, m.google_id))
            await put(self.db, m.id, {'google_etag': g.get('etag'), 'google_base': from_google(g, self.cal.zone), 'google_info': info_of(g)})
            unheard.pop(m.google_id, None)
            raise GoogleError('stale', 'This is in Google already') from None
        await self._noted(m, g)
        unheard.pop(m.google_id, None)

    async def _change_master(self):
        m = self.master
        changes = differs(self.here, m.google_base)
        if 'time' in changes:  # Google may drop changed occurrences when their series moves. From then on PA looks before it relies on them.
            for k in self.kids:
                if k.google_base:
                    await self._keep(k, {'google_base': k.google_base | {'unsure': True}, 'sent': None})
        if not changes:
            await self._done(m)
            return
        try:
            g = await self._patch(m, to_google(self.here, changes, emails=(m.google_info or {}).get('emails')), self.here)
        except GoogleError as e:
            await self._read_again(m, e)
        else:
            await self._noted(m, g)

    # Its changed occurrences

    def _heir_of(self, k: Event) -> Event | None:
        """The one that now stands where this one was planned."""
        return next((x for x in self.kids if x is not k and x.deleted_at is None and x.origin == k.google_base['origin']), None)

    async def _settle_old_names(self):
        """Some occurrences are as planned again, or planned for another time. What Google has under their old name is put right first."""
        leaving = [k for k in self.kids if k.google_base and dirty(k) and (k.deleted_at is not None or k.origin != k.google_base['origin'])]
        while leaving:
            k = next((x for x in leaving if not ((heir := self._heir_of(x)) and heir.google_id)), leaving[0])
            leaving.remove(k)
            base, heir, id = k.google_base, self._heir_of(k), k.google_id
            self.left.add(id)
            if not heir and comes_by(self.master.series, base['origin']):
                await self._as_planned(k, base['origin'])
                continue
            if not heir and not base['cancelled']:
                await self._delete(self.home, id)
            await self._keep(k, NOTHING)
            if heir and not heir.google_id:
                await self._keep(heir, {'google_id': id, 'google_home': self.home, 'google_etag': None, 'google_base': base | {'unsure': True}, 'sent': None})

    async def _as_planned(self, k: Event, origin: str):
        """Like all the others again. Google keeps a record of its own for it, so PA does too."""
        m, as_ = self.master, planned_at(self.here, origin)
        g, id = None, k.google_id
        async with _may_be_gone():
            fields = [name for name in FIELDS if self._may(name)]
            g = await self._patch(k, to_google(as_, fields, once=True) | {'status': 'confirmed'}, as_, checked=False)
        async with self.db.transaction() as t:
            await put(t, k.id, NOTHING)
            if g:
                await insert(t, {'calendar_id': m.calendar_id, 'series_id': m.id, 'origin': origin} | columns_of(as_, m.time_zone) | {
                    'google_id': id, 'google_home': self.home, 'google_etag': g.get('etag'), 'google_base': as_ | {'origin': origin}, 'sent': 1})
        for name, v in NOTHING.items():
            setattr(k, name, v)

    async def _send_occurrence(self, k: Event) -> float | None:
        if k.deleted_at is not None:
            await self._done(k)
            return None
        if k.cancelled and not (k.google_base and k.google_base['cancelled']) and (wait := _still_to_undo(k.changed_at)):
            return wait
        planned, now, was = planned_at(self.here, k.origin), shared_of(k), k.google_base
        if was and was.get('unsure'):
            if g := await self._look(k.google_id):
                was, k.google_etag = occurrence_of(g, self.cal.zone, planned), g.get('etag')
            else:
                was = None
                await self._keep(k, NOTHING)
        if not was:
            found = await self._find(k.origin)
            if not found:  # Google's series does not come by then
                if comes_by(self.master.series, k.origin):
                    await self._done(k, google_error='Google does not have this day in the series')
                else:
                    await bury(self.db, k)
                return None
            again = found['id'] in self.left
            was = occurrence_of(found, self.cal.zone, planned) if again or found.get('status') == 'cancelled' else planned
            if same(now, was) and not again:  # like all the others: Google has no record of it, so PA needs none
                await bury(self.db, k)
                return None
            # The answer may get lost. Then PA still knows that Google may have changed this one.
            await self._keep(k, {'google_id': found['id'], 'google_home': self.home, 'google_etag': None,
                                 'google_base': was | {'origin': k.origin, 'unsure': True}})
        if k.cancelled:
            if not was['cancelled']:
                await self._delete(self.home, k.google_id)
            await self._done(k, google_id=k.google_id, google_home=self.home, google_etag=None, google_base=planned | {'cancelled': True, 'origin': k.origin})
            return None
        fields = [name for name in (FIELDS if was['cancelled'] else differs(now, was)) if self._may(name)]
        if not fields:
            if not k.google_base.get('unsure'):
                await self._done(k)
                return None
            fields = ['title'] if self._may('title') else []  # so that Google certainly has a record of it
        body = to_google(now, fields, once=True, emails=(k.google_info or {}).get('emails')) | {'status': 'confirmed'}
        try:
            g = await self._patch(k, body, now)
        except GoogleError as e:
            await self._read_again(k, e)
        else:
            await self._noted(k, g, google_home=self.home)
        return None

    async def _find(self, origin: str) -> dict | None:
        """Google's own name for one occurrence of the series."""
        series = self.master.google_id

        def is_it(g: dict) -> bool:
            return bool(g.get('originalStartTime')) and origin_of(g['originalStartTime']) == origin
        try:
            said = await self.google.get(f'{path_of(self.home, series)}/instances', originalStart=origin, showDeleted=True, maxResults=25)
            if found := next(filter(is_it, said.get('items', [])), None):
                return found
        except GoogleError as e:
            if e.problem not in ('gone', 'refused'):
                raise
        # Named the way Google has always done it. Only believed when Google says it is the right one.
        g = await self._look(f'{series}_{origin.replace("-", "").replace(":", "")}')
        return g if g and is_it(g) else None
