"""The databases that are open, and which modules are at work in each."""

import asyncio

from .db import Database, close_control, migrate, user_database
from .modules import Module, at_work, modules, needed_by

core = [
    'create table pa_app (id text primary key, enabled boolean not null, installed_at timestamptz not null default now())',
]


class Open:
    """One user's database for as long as PA has it open."""

    def __init__(self, name: str, db: Database):
        self.name, self.db = name, db
        self.on: dict[str, Module] = {}
        self._one_at_a_time = asyncio.Lock()

    async def chosen(self) -> dict[str, bool]:
        """What was turned on or off by hand. A module that was never touched is not in it."""
        return {r['id']: r['enabled'] for r in await self.db.rows('select id, enabled from pa_app')}

    async def settle(self):
        """Starts what was turned on since the last time, and stops what was turned off."""
        async with self._one_at_a_time:
            wanted = at_work(modules, await self.chosen())
            for m in [m for m in reversed(self.on.values()) if m not in wanted]:
                del self.on[m.id]
                await m.hook('stop')(self.db)
            for m in wanted:
                if m.id not in self.on:
                    await migrate(self.db, m.id, m.migrations)
                    self.on[m.id] = m
                    await m.hook('start')(self.db)

    async def turn_on(self, module: Module):
        """Together with the modules it needs."""
        all_of_them = needed_by(modules, module)
        for m in all_of_them:
            await migrate(self.db, m.id, m.migrations)
        async with self.db.transaction() as t:
            for m in all_of_them:
                await t.run('insert into pa_app(id,enabled) values ($1,true) on conflict (id) do update set enabled=true', m.id)
        await self.settle()

    async def turn_off(self, module: Module):
        """Hides it and blocks its addresses; its data stays."""
        await self.db.run('insert into pa_app(id,enabled) values ($1,false) on conflict (id) do update set enabled=false', module.id)
        await self.settle()

    async def changed(self, module: Module):
        """Something was changed through a module: tells those that build on it."""
        for m in list(self.on.values()):
            if module.id in m.depends:
                await m.hook('changed')(self.db, module.id)

    async def close(self):
        async with self._one_at_a_time:
            for m in reversed(self.on.values()):
                await m.hook('stop')(self.db)
            self.on.clear()
            await self.db.close()


_open: dict[str, asyncio.Task[Open]] = {}


async def _opening(name: str, password: str | None) -> Open:
    it = Open(name, user_database(name, password))
    try:
        await migrate(it.db, 'core', core)
        await it.settle()
    except BaseException:
        await it.close()
        raise
    return it


async def open_database(name: str, password: str | None) -> Open:
    task = _open.get(name)
    if task is None:
        task = _open[name] = asyncio.create_task(_opening(name, password))
    try:
        return await asyncio.shield(task)
    except BaseException:
        if task.done() and _open.get(name) is task:
            del _open[name]
        raise


async def close_database(name: str):
    if task := _open.pop(name, None):
        try:
            it = await task
        except Exception:  # it never opened
            return
        await it.close()


async def close_all():
    await asyncio.gather(*map(close_database, list(_open)))
    await close_control()
