"""Runs PA for a test file: on databases of its own, which are dropped at the end."""

import asyncio
import json
import os
import re
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import psycopg
import uvicorn
from psycopg import sql
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row

from base import crypto, web
from base.app import create_app
from base.config import config
from base.db import Database, names
from base.store import open_database

MASTER, PASSWORD = 'master-pass-1', 'alice-pass-12'


@dataclass
class Answer:
    status: int
    data: Any
    cookie: str
    headers: httpx.Headers


class Pa:
    _count = 0

    def __enter__(self) -> 'Pa':
        Pa._count += 1
        #: Every database and role of this run begins with it, and nothing else is ever dropped.
        self.own = f'patest_{os.getpid()}_{Pa._count}_{int(time.time()):x}_'
        config.control_db, config.db_prefix = f'{self.own}control', self.own
        config.key_file = Path(tempfile.gettempdir(), f'{self.own}.key')
        crypto._own_key = None
        web._attempts.clear()
        self.cookie = ''
        self._server = uvicorn.Server(uvicorn.Config(create_app(), port=0, log_level='warning', access_log=False, server_header=False,
                                                     proxy_headers=False, ws='none', timeout_graceful_shutdown=1))
        self._thread = threading.Thread(target=lambda: asyncio.run(self._serve()))
        self._thread.start()
        while not self._server.started:
            assert self._thread.is_alive(), 'PA did not start'
            time.sleep(0.01)
        self.origin = f'http://127.0.0.1:{self._server.servers[0].sockets[0].getsockname()[1]}'
        self._http = httpx.Client(base_url=self.origin, timeout=30, trust_env=False)
        return self

    async def _serve(self):
        self._loop = asyncio.get_running_loop()
        await self._server.serve()

    def __exit__(self, *_):
        self._http.close()
        self._server.should_exit = True
        self._thread.join()
        with psycopg.connect(config.admin_url, autocommit=True) as c:
            for what, find in (('database', 'select datname from pg_database where starts_with(datname, %s)'),
                               ('role', 'select rolname from pg_roles where starts_with(rolname, %s)')):
                for (name,) in c.execute(find, (self.own,)).fetchall():
                    c.execute(sql.SQL('drop {} {}' + (' with (force)' if what == 'database' else '')).format(sql.SQL(what), sql.Identifier(name)))
        config.key_file.unlink(missing_ok=True)

    # Asking

    def call(self, method: str, path: str, body: Any = None, cookie: str | None = None, headers: dict | None = None) -> Answer:
        """`body`: bytes go as a file, anything else as JSON."""
        given = {'x-pa': '1'} if headers is None else headers
        if cookie := self.cookie if cookie is None else cookie:
            given = given | {'cookie': cookie}
        if body is not None and not isinstance(body, bytes):
            body, given = json.dumps(body), given | {'content-type': 'application/json'}
        r = self._http.request(method, f'/api{path}', headers=given, content=body)
        self._http.cookies.clear()  # who asks is said each time
        try:
            data = r.json()
        except json.JSONDecodeError:
            data = r.text
        return Answer(r.status_code, data, r.headers.get('set-cookie', '').split(';')[0], r.headers)

    def ok(self, method: str, path: str, body: Any = None) -> Any:
        """The answer of a request that has to work."""
        r = self.call(method, path, body)
        assert r.status < 300, f'{method} {path}: {r.status} {r.data}'
        return r.data

    def sign_up(self, name: str = 'alice', password: str = PASSWORD) -> str:
        self.call('POST', '/setup', {'master': MASTER})
        self.cookie = self.call('POST', '/databases', {'master': MASTER, 'name': name, 'login': name, 'password': password}).cookie
        assert self.cookie
        return self.cookie

    # Looking inside

    def run(self, work):
        """Runs something of PA's where PA runs."""
        return asyncio.run_coroutine_threadsafe(work, self._loop).result(30)

    @property
    def db(self) -> Database:
        """Alice's database, as PA has it open."""
        return self.run(open_database('alice', None)).db

    def rows(self, query: str, *given, name: str = 'alice') -> list[dict]:
        """Straight from a user's database, past PA."""
        with psycopg.connect(make_conninfo(config.admin_url, dbname=names(name)[0]), autocommit=True, row_factory=dict_row, cursor_factory=psycopg.RawCursor) as c:
            cursor = c.execute(query, given or None)
            return cursor.fetchall() if cursor.description else []


def words(answer: Answer) -> str:
    return answer.data['error'] if isinstance(answer.data, dict) else re.sub(r'\s+', ' ', answer.data)
