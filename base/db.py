"""PostgreSQL: the control database, one database and role per user, and the tables of each module."""

import asyncio
import re
import threading
import time
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager

import psycopg
from psycopg import AsyncConnection, AsyncRawCursor, sql
from psycopg.conninfo import make_conninfo
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row

from . import values  # noqa: F401  registers how values travel
from .config import config
from .crypto import token


#: Set when the Mac app has gone and PA is about to end. Postgres.app would not know a new connection as PA's any more,
#: and would ask on the screen who this is.
ending = threading.Event()


async def _connect(url: str, **more) -> AsyncConnection:
    if ending.is_set():
        raise psycopg.OperationalError('PA is ending')
    return await AsyncConnection.connect(
        make_conninfo(url, **more), autocommit=True, prepare_threshold=None, row_factory=dict_row, cursor_factory=AsyncRawCursor)


def with_words(text: str) -> list[str]:
    """For `ilike all($1)`: text in which every one of these words appears."""
    return ['%' + re.sub(r'([\\%_])', r'\\\1', word) + '%' for word in text.split()]


class Queries:
    """Runs SQL. Values are given apart from it, as $1, $2 and so on, and never become part of its text."""

    def _connection(self):
        raise NotImplementedError

    async def rows(self, query, *given) -> list[dict]:
        async with self._connection() as c:
            cursor = await c.execute(query, given or None)
            return await cursor.fetchall() if cursor.description else []

    async def one(self, query, *given) -> dict | None:
        """The first row, or None."""
        async with self._connection() as c:
            return await (await c.execute(query, given or None)).fetchone()

    async def value(self, query, *given):
        """The first column of the first row, or None."""
        row = await self.one(query, *given)
        return next(iter(row.values())) if row else None

    async def run(self, query, *given) -> int:
        """How many rows it changed."""
        async with self._connection() as c:
            return (await c.execute(query, given or None)).rowcount


class Transaction(Queries):
    """All of it happens, or none of it."""

    def __init__(self, connection: AsyncConnection):
        self._own = connection

    @asynccontextmanager
    async def _connection(self):
        yield self._own

    @asynccontextmanager
    async def part(self) -> AsyncIterator[None]:
        """A part of it. When that fails, the rest can still happen."""
        async with self._own.transaction():
            yield


class Database(Queries):
    """A database, with a few connections that are used again and again."""

    def __init__(self, url: str, size: int = 5, **more):
        self._how = (url, more)
        self._room = asyncio.Semaphore(size)
        self._idle: list[tuple[float, AsyncConnection]] = []
        self._closed = False

    async def _take(self) -> AsyncConnection:
        while self._idle:
            since, c = self._idle.pop()
            if time.monotonic() - since < 1 or await _answers(c):
                return c
            await c.close()
        url, more = self._how
        return await _connect(url, **more)

    @asynccontextmanager
    async def _connection(self) -> AsyncIterator[AsyncConnection]:
        async with self._room:
            c = await self._take()
            try:
                yield c
            finally:
                if self._closed or c.closed or c.info.transaction_status != TransactionStatus.IDLE:
                    await c.close()
                else:
                    self._idle.append((time.monotonic(), c))

    @asynccontextmanager
    async def transaction(self) -> AsyncIterator[Transaction]:
        async with self._connection() as c, c.transaction():
            yield Transaction(c)

    async def close(self):
        self._closed = True
        while self._idle:
            await self._idle.pop()[1].close()


async def _answers(c: AsyncConnection) -> bool:
    """PostgreSQL may have been restarted while the connection was idle."""
    try:
        await c.execute('select 1')
        return True
    except psycopg.Error:
        return False


@asynccontextmanager
async def _admin() -> AsyncIterator[Transaction]:
    """A short connection that may create and drop databases and roles."""
    async with await _connect(config.admin_url) as c:
        yield Transaction(c)


# The control database: which databases exist, and who is signed in

class _Control:
    """`control` is there from the start, its connections only once PA has started."""
    db: Database | None = None

    def __getattr__(self, name):
        if self.db is None:
            raise RuntimeError('init_control() has not run')
        return getattr(self.db, name)


control = _Control()


async def init_control():
    name = sql.Identifier(config.control_db)
    async with _admin() as admin:
        await admin.run('select pg_advisory_lock(7200)')  # if PA is started twice, one after the other. It ends with this connection
        if not await admin.one('select 1 from pg_database where datname=$1', config.control_db):
            await admin.run(sql.SQL('create database {} template template0').format(name))
        await admin.run(sql.SQL('revoke connect, temporary on database {} from public').format(name))
        control.db = Database(make_conninfo(config.admin_url, dbname=config.control_db))
        await control.run('''
            create table if not exists setting (key text primary key, value text not null);
            create table if not exists tenant (
              name text primary key, db_name text not null unique, role_name text not null unique,
              login text not null, secret text not null, created_at timestamptz not null default now());
            create table if not exists session (
              id_hash text primary key, tenant text not null references tenant on delete cascade,
              secret text not null, created_at timestamptz not null default now(),
              expires_at timestamptz not null);''')


async def close_control():
    if control.db:
        await control.db.close()
        control.db = None


# One database and one PostgreSQL role per user

def names(name: str) -> tuple[str, str]:
    """The names of a user's database and of the role that owns it."""
    return config.db_prefix + name, f'{config.db_prefix}{name}_owner'


async def create_database(name: str) -> str:
    """Returns the password of its role."""
    db, role = map(sql.Identifier, names(name))
    password = token()
    async with _admin() as admin:
        await admin.run(sql.SQL('create role {} login nosuperuser nocreatedb nocreaterole password {}').format(role, sql.Literal(password)))
        try:
            await admin.run(sql.SQL('grant {} to current_user').format(role))
            await admin.run(sql.SQL('create database {} owner {} template template0').format(db, role))
        except psycopg.Error:
            await admin.run(sql.SQL('drop role {}').format(role))
            raise
        await admin.run(sql.SQL('revoke all on database {} from public').format(db))
    return password


async def drop_database(name: str):
    db, role = map(sql.Identifier, names(name))
    async with _admin() as admin:
        await admin.run(sql.SQL('drop database if exists {} with (force)').format(db))
        await admin.run(sql.SQL('drop role if exists {}').format(role))


async def set_role_password(name: str, password: str):
    async with _admin() as admin:
        await admin.run(sql.SQL('alter role {} password {}').format(sql.Identifier(names(name)[1]), sql.Literal(password)))


def user_database(name: str, password: str | None) -> Database:
    """Without a password (sign-in turned off), PA's own connection takes on the database's role."""
    db, role = names(name)
    if password is None:
        return Database(make_conninfo(config.admin_url, dbname=db, options=f'-c role={role}'))
    return Database(make_conninfo(config.admin_url, dbname=db, user=role, password=password))


# Tables

async def migrate(db: Database, module: str, steps: Sequence[str]):
    """Brings a module's tables up to date. Steps that were shipped never change; new ones go at the end."""
    async with db.transaction() as t:
        await t.run('select pg_advisory_xact_lock(7201)')
        await t.run('create table if not exists pa_migration (app text, version int, at timestamptz default now(), primary key (app, version))')
        done = await t.value('select coalesce(max(version),0) from pa_migration where app=$1', module)
        for version, step in enumerate(steps[done:], done + 1):
            await t.run(step)
            await t.run('insert into pa_migration(app,version) values ($1,$2)', module, version)
