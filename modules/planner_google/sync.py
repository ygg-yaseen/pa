"""Keeps a database in step with Google for as long as it is open."""

import asyncio
import logging
import math
import time
from datetime import UTC, datetime

from base.db import Database
from modules.planner.live import listen, tell
from modules.planner.undo import sweep

from .client import Google, GoogleError, read_account
from .pull import Linked, pull, pull_calendars
from .push import push, waiting

log = logging.getLogger('pa.google')

MINUTE = 60
#: How often to look for news: in your own calendars, in those that can only be read, and in the list of calendars.
OWN, READ, LIST = MINUTE, 30 * MINUTE, 15 * MINUTE
#: Several changes in a row go together.
PAUSE = 1


def _older(at: datetime | None, seconds: float) -> bool:
    return at is None or (datetime.now(UTC) - at).total_seconds() > seconds


class Sync:
    def __init__(self, db: Database):
        self.db = db
        #: What it is busy with, for the screens
        self.doing: str | None = None
        self._stop, self._wake = asyncio.Event(), asyncio.Event()
        self._pull_at, self._push_at = 0.0, math.inf  # when to look for news in Google, and when to send what is waiting here
        self._everything = False
        self._callers: list[asyncio.Future] = []  # people waiting for the next look at everything to end
        self._failures = 0
        self._way: tuple[str, Google] | None = None
        self._deaf = listen(db, self._hear)
        self._task = asyncio.create_task(self._run())

    def _hear(self, news: dict):
        if news.get('events') and news.get('by') != 'google':
            self._push_at = time.monotonic() + PAUSE
            self._wake.set()

    async def end(self):
        self._deaf()
        self._stop.set()
        self._wake.set()
        await self._task

    async def now(self, everything: bool):
        ended = asyncio.get_running_loop().create_future()
        self._callers.append(ended)
        self._pull_at, self._everything = 0.0, self._everything or everything
        self._wake.set()
        await ended

    def _look_in(self, seconds: float):
        """Or sooner, if somebody has asked for it in the meantime."""
        self._pull_at = min(self._pull_at, time.monotonic() + seconds)

    async def _run(self):
        while not self._stop.is_set():
            now, next_ = time.monotonic(), min(self._pull_at, self._push_at)
            if next_ > now:
                self._wake.clear()
                try:
                    await asyncio.wait_for(self._wake.wait(), None if next_ == math.inf else next_ - now)
                except TimeoutError:
                    pass
                continue
            look = self._pull_at <= now
            callers = []
            if look:
                callers, self._callers = self._callers, []
            try:
                await self._round(look)
            except Exception:  # the database could not be reached
                if not self._stop.is_set():
                    log.exception('could not work with the database')
                self._look_in(MINUTE)
            self.doing = None
            _tell(callers)
        _tell(self._callers)
        if self._way:
            await self._way[1].close()

    async def _round(self, look: bool):
        everything = look and self._everything
        self._push_at = math.inf
        if look:
            self._pull_at, self._everything = math.inf, False
        account = await read_account(self.db)
        if not account or not account.client or not account.refresh:
            return  # nothing to do until somebody signs in
        if not self._way or self._way[0] != account.refresh:
            if self._way:
                await self._way[1].close()
            self._way = account.refresh, Google(account.client, account.refresh, self._stop)
        google = self._way[1]
        async with self.db.transaction() as lock:
            # PA may be running twice. Then only one of them talks to Google at a time.
            if not await lock.value('select pg_try_advisory_xact_lock(7202)'):
                self._look_in(10)
                self._everything = self._everything or everything
                return
            try:
                if look:
                    await self._fetch(google, everything or _older(account.listed_at, LIST), everything, account.email)
                sent, wait = await push(self.db, google, lambda left: self._say(f'Sending {left} changes to Google'))
                if sent:
                    tell(self.db, events=True, by='google')
                if wait is not None:
                    self._push_at = min(self._push_at, time.monotonic() + wait)
                if look:
                    self._look_in(OWN)
                    await sweep(self.db)
                self._failures = 0
                if look or account.problem:
                    await self.db.run('update pl_google set problem=null, message=null, synced_at=now()')
                if account.problem:
                    tell(self.db, meta=True)
            except Exception as e:
                if not self._stop.is_set():
                    await self._failed(e, account.problem, account.message)
            finally:
                if self.doing:
                    self.doing = None
                    tell(self.db, google=True)

    async def _failed(self, e: Exception, problem: str | None, message: str | None):
        """Tries again soon, then less and less often. When somebody has to sign in, that starts it again."""
        if isinstance(e, GoogleError):
            now = e.problem, e.message
        else:
            log.error('something went wrong', exc_info=e)
            now = 'trouble', 'Something went wrong while PA was talking to Google'
        wait = min(15 * 2**min(self._failures, 10), (2 if now[0] == 'offline' else 15) * MINUTE)
        self._failures += 1
        if now[0] not in ('signed_out', 'no_key'):
            self._look_in(wait)
        await self.db.run('update pl_google set problem=$1, message=$2 where refresh is not null', *now)
        if now != (problem, message):
            tell(self.db, meta=True)

    def _say(self, doing: str):
        self.doing = doing
        tell(self.db, google=True)

    async def _fetch(self, google: Google, list_: bool, everything: bool, email: str | None):
        if list_:
            if everything:
                self._say('Looking for your calendars')
            if await pull_calendars(self.db, google, email):
                tell(self.db, meta=True, events=True, by='google')
        for c in await self.db.rows('select id, name, google_id, zone, sync_token, writable, synced_at from pl_calendar where google_id is not null order by writable desc, id'):
            if self._stop.is_set():
                return
            name, synced_at = c.pop('name'), c.pop('synced_at')
            if not c['writable'] and not everything and not _older(synced_at, READ):
                continue
            if everything or not synced_at:
                self._say(f'Reading “{name}”')
            try:
                if await pull(self.db, google, Linked(**c)):
                    tell(self.db, events=True, by='google')
            except GoogleError as e:
                if e.problem != 'gone':
                    raise
                await self.db.run('update pl_google set listed_at=null')  # it is no longer there: look at the list again


def _tell(callers: list[asyncio.Future]):
    for ended in callers:
        if not ended.done():
            ended.set_result(None)


_at_work: dict[Database, Sync] = {}


async def start(db: Database):
    if db not in _at_work:
        _at_work[db] = Sync(db)


async def stop(db: Database):
    if it := _at_work.pop(db, None):
        await it.end()


async def sync_now(db: Database, everything: bool = True):
    """Looks for news now, and ends when that is done. `everything`: also in calendars that rarely change, and for new calendars."""
    if it := _at_work.get(db):
        await it.now(everything)


async def status_of(db: Database) -> dict:
    """For the screens."""
    a, it = await read_account(db), _at_work.get(db)
    if not a:
        return {'client': None, 'connected': False, 'email': None, 'synced_at': None, 'problem': None, 'message': None, 'doing': None, 'waiting': 0, 'refused': []}
    return {
        'client': a.client and {'project': a.client.project}, 'connected': bool(a.client and a.refresh), 'email': a.email, 'synced_at': a.synced_at,
        'problem': a.problem, 'message': a.message, 'doing': it.doing if it else None, 'waiting': await waiting(db) if a.refresh else 0,
        'refused': await db.rows('''select coalesce(e.series_id, e.id) event, e.title, e.google_error message from pl_event e
            where e.google_error is not null and e.deleted_at is null order by e.id desc limit 20'''),
    }
