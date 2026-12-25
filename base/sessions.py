"""Who is signed in, and which database is theirs."""

import re
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request, Response

from .config import config
from .crypto import open_with_token, seal_with_token, sha256, token
from .db import Database, control
from .store import Open, open_database
from .web import Problem, host_of

COOKIE = 'pa_session'


@dataclass
class Session:
    id_hash: str
    name: str
    login: str
    open: Open


async def start_session(response: Response, name: str, secret: str):
    """The database password is stored encrypted with a key derived from the cookie, and only a hash of the cookie is
    stored, so the control database alone opens nothing."""
    t = token()
    await control.run('delete from session where expires_at < now()')
    await control.run("insert into session(id_hash,tenant,secret,expires_at) values ($1,$2,$3, now() + $4 * interval '1 hour')",
                      sha256(t), name, seal_with_token(t, secret), config.session_hours)
    response.set_cookie(COOKIE, t, httponly=True, samesite='strict', secure=config.secure_cookie, path='/')


def clear_cookie(response: Response):
    response.delete_cookie(COOKIE, httponly=True, samesite='strict', secure=config.secure_cookie, path='/')


# Sign-in turned off: one database opens by itself

async def sign_in_is_off(name: str) -> bool:
    return bool(await control.one("select 1 from setting where key='open' and value=$1", name))


async def set_sign_in(name: str, required: bool):
    if required:
        await control.run("delete from setting where key='open' and value=$1", name)
    else:
        await control.run("insert into setting values ('open',$1) on conflict (key) do update set value=excluded.value", name)


#: What proxies and tunnels add to the requests they pass on.
_PASSED_ON = ('x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'via')


def is_this_computer(request: Request) -> bool:
    """Only for PA's own pages opened on this computer. Everyone else still signs in: other devices, anything passed on by
    a proxy or tunnel, and other websites (which the strict cookie would otherwise keep out)."""
    return ((request.client.host if request.client else '') in ('127.0.0.1', '::1', '::ffff:127.0.0.1')
            and host_of(request) in ('localhost', '127.0.0.1', '[::1]')
            and not any(name in request.headers for name in _PASSED_ON)
            and request.headers.get('sec-fetch-site', 'none') in ('same-origin', 'none'))


async def signed_in(request: Request) -> Session:
    given = re.search(r'(?:^|;\s*)pa_session=([a-f0-9]{64})', request.headers.get('cookie', ''))
    if given:
        t = given[1]
        # Sliding expiry: each use extends the session.
        row = await control.one("""update session s set expires_at = now() + $2 * interval '1 hour' from tenant n
            where s.id_hash=$1 and s.expires_at > now() and n.name=s.tenant returning n.name, n.login, s.secret""",
                                sha256(t), config.session_hours)
        secret = row and open_with_token(t, row['secret'])
        if secret:
            return Session(sha256(t), row['name'], row['login'], await open_database(row['name'], secret))
    if is_this_computer(request):
        row = await control.one("select n.name, n.login from setting s join tenant n on n.name=s.value where s.key='open'")
        if row:
            return Session('', row['name'], row['login'], await open_database(row['name'], None))
    raise Problem(401, 'Your session has ended. Please sign in again.' if given else 'Please sign in')


SignedIn = Annotated[Session, Depends(signed_in)]


async def _own_database(session: SignedIn) -> Database:
    return session.open.db


#: The database of whoever is signed in: `async def cards(db: Db)`.
Db = Annotated[Database, Depends(_own_database)]
