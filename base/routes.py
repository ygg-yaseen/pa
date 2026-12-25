"""PA's own addresses: databases, signing in and the App Store."""

import re
from typing import Annotated

from fastapi import Depends, Request, Response
from pydantic import BeforeValidator, Field

from . import crypto, db
from .db import control
from .modules import modules
from .sessions import SignedIn, clear_cookie, set_sign_in, sign_in_is_off, signed_in, start_session
from .store import close_database, open_database
from .web import Body, Problem, Router, guarded, rule, visitor_of

Trimmed = BeforeValidator(lambda v: v.strip() if isinstance(v, str) else v)
Small = BeforeValidator(lambda v: v.strip().lower() if isinstance(v, str) else v)

DatabaseName = Annotated[str, Small, rule(re.compile(r'[a-z][a-z0-9_]{1,29}').fullmatch,
                                          'Database name: 2-30 characters, small letters, numbers or _, starting with a letter')]
Login = Annotated[str, Trimmed, rule(lambda v: len(v) >= 2, 'Login is too short'), Field(max_length=100)]
Password = Annotated[str, rule(len, 'Enter your password'), Field(max_length=200)]
NewPassword = Annotated[str, rule(lambda v: len(v) >= 10, 'Password must be at least 10 characters'), Field(max_length=200)]

visitors = Router()
router = Router(dependencies=[Depends(signed_in)])  # everything here needs a signed-in user

OK = {'ok': True}


# Master password and database manager

async def _master() -> str | None:
    return await control.value("select value from setting where key='master'")


async def check_master(request: Request, given: str):
    hashed = await _master()
    if not hashed:
        raise Problem(409, 'Set a master password first')

    async def check():
        return await crypto.verify_password(given, hashed) or None
    await guarded(f'master|{visitor_of(request)}', check, 'Wrong master password')


async def unlock(request: Request, name: str, login: str | None, password: str) -> str:
    """Checks a database's own credentials and returns its PostgreSQL password."""
    async def check():
        row = await control.one('select login, secret from tenant where name=$1', name)
        if not row:
            await crypto.hash_password(password)  # the same work, so timing does not reveal names
            return None
        secret = await crypto.open_with_password(password, row['secret'])
        return secret if login is None or login.lower() == row['login'].lower() else None
    return await guarded(f'db|{name}|{visitor_of(request)}', check, 'Those details do not match')


@visitors.get('/status')
async def status():
    return {'ready': bool(await _master()), 'hasDatabases': await control.value('select exists(select 1 from tenant)')}


class Setup(Body):
    master: NewPassword


@visitors.post('/setup')
async def setup(b: Setup):
    if not await control.run("insert into setting values ('master',$1) on conflict do nothing", await crypto.hash_password(b.master)):
        raise Problem(409, 'A master password is already set')
    return OK


class Master(Body):
    master: Password


@visitors.post('/databases/list')
async def list_databases(b: Master, request: Request):
    await check_master(request, b.master)
    return await control.rows('''select t.name, t.login, t.created_at, pg_database_size(d.oid) size
        from tenant t left join pg_database d on d.datname=t.db_name order by t.name''')


class NewDatabase(Master):
    name: DatabaseName
    login: Login
    password: NewPassword


@visitors.post('/databases', status_code=201)
async def new_database(b: NewDatabase, request: Request, response: Response):
    await check_master(request, b.master)
    name, role = db.names(b.name)
    if await control.one('select 1 from pg_database where datname=$1 union all select 1 from pg_roles where rolname=$2', name, role):
        raise Problem(409, 'A database with this name already exists')
    secret = await db.create_database(b.name)
    try:
        await control.run('insert into tenant(name,db_name,role_name,login,secret) values ($1,$2,$3,$4,$5)',
                          b.name, name, role, b.login, await crypto.seal_with_password(b.password, secret))
        await open_database(b.name, secret)
    except BaseException:
        await control.run('delete from tenant where name=$1', b.name)
        await close_database(b.name)
        await db.drop_database(b.name)
        raise
    await start_session(response, b.name, secret)
    return OK


class OldDatabase(Master):
    name: DatabaseName
    password: Password


@visitors.post('/databases/delete')
async def delete_database(b: OldDatabase, request: Request):
    """Needs both the master password and the database's own password."""
    await check_master(request, b.master)
    await unlock(request, b.name, None, b.password)
    await close_database(b.name)
    await db.drop_database(b.name)
    await control.run('delete from tenant where name=$1', b.name)
    await set_sign_in(b.name, True)
    return OK


# Signing in

class LogIn(Body):
    database: Annotated[str, Small, Field(max_length=60)]
    login: Annotated[str, Trimmed, Field(max_length=100)]
    password: Password


@visitors.post('/login')
async def log_in(b: LogIn, request: Request, response: Response):
    secret = await unlock(request, b.database, b.login, b.password)
    await open_database(b.database, secret)
    await start_session(response, b.database, secret)
    return OK


@router.post('/logout')
async def log_out(session: SignedIn, response: Response):
    await control.run('delete from session where id_hash=$1', session.id_hash)
    clear_cookie(response)
    return OK


@router.post('/logout-all')
async def log_out_everywhere(session: SignedIn, response: Response):
    await control.run('delete from session where tenant=$1', session.name)
    clear_cookie(response)
    return OK


class ChangePassword(Body):
    current: Password
    next: NewPassword


@router.post('/password')
async def change_password(b: ChangePassword, session: SignedIn, request: Request):
    secret = await unlock(request, session.name, None, b.current)
    await control.run('update tenant set secret=$2 where name=$1', session.name, await crypto.seal_with_password(b.next, secret))
    await control.run('delete from session where tenant=$1 and id_hash<>$2', session.name, session.id_hash)
    return OK


class SignIn(Body):
    required: bool
    password: Password


@router.post('/sign-in')
async def require_sign_in(b: SignIn, session: SignedIn, request: Request, response: Response):
    """Both ways need the password: to prove who is asking, and so nobody turns sign-in back on without knowing it."""
    secret = await unlock(request, session.name, None, b.password)
    await set_sign_in(session.name, b.required)
    if b.required:
        await start_session(response, session.name, secret)  # whoever turned it on stays signed in
    return OK


# App Store

@router.get('/me')
async def me(session: SignedIn):
    await session.open.settle()
    chosen = await session.open.chosen()
    on = session.open.on
    return {
        'database': session.name,
        'login': session.login,
        'signIn': not await sign_in_is_off(session.name),
        'apps': [{'id': m.id, 'name': m.name, 'tagline': m.summary, 'features': m.features, 'available': m.installable,
                  'enabled': m.id in on, 'hasData': m.id in chosen} for m in modules if m.application],
        # What works between apps. `ready`: everything it connects is on.
        'connections': [{'id': m.id, 'name': m.name, 'tagline': m.summary, 'features': m.features, 'connects': m.depends,
                         'enabled': m.id in on, 'ready': all(d in on for d in m.depends)} for m in modules if not m.application],
    }


@router.post('/apps/{id}/enable')
async def enable(id: str, session: SignedIn):
    module = next((m for m in modules if m.id == id and m.installable), None)
    if not module:
        raise Problem(404, 'This app is not available yet')
    await session.open.turn_on(module)
    return OK


@router.post('/apps/{id}/disable')
async def disable(id: str, session: SignedIn):
    if module := next((m for m in modules if m.id == id), None):
        await session.open.turn_off(module)
    return OK
