"""The addresses of the connection with Google, below /api/apps/planner-google, and coming back from Google."""

from html import escape
from typing import Annotated, Any

from fastapi import Body as Given
from fastapi import Request
from fastapi.responses import HTMLResponse
from pydantic import Field

from base.crypto import seal_here
from base.fields import whole
from base.sessions import Db
from base.web import Exactly, Problem, Router, beside, host_of
from modules.planner.events import put, read_events
from modules.planner.live import tell
from modules.planner.routes import keep_one

from .client import NEEDED, Google, GoogleError, Visit, finish_visit, read_account, read_client, revoke, save_client, sign_in_url, visit_of
from .convert import calendar_from, columns_of
from .pull import NOTHING, list_calendars, may_change
from .sync import start, status_of, stop, sync_now

router = Router()

OK = {'ok': True}


@router.get('/status')
async def status(db: Db):
    return await status_of(db)


@router.put('/client')
async def keep_client(file: Annotated[Any, Given()], db: Db):
    await save_client(db, read_client(file))
    tell(db, meta=True)
    return await status_of(db)


@router.post('/sign-in')
async def sign_in(request: Request, db: Db):
    """Google brings people back to this computer, so they have to be at it."""
    if host_of(request) not in ('localhost', '127.0.0.1', '[::1]'):
        raise Problem(409, 'Please do this on the computer that PA runs on')
    a = await read_account(db)
    if not a or not a.client:
        raise Problem(409, 'Add the file from Google first')
    return {'url': sign_in_url(db, a.client, f'http://127.0.0.1:{request.scope["server"][1]}', a.email)}


class SyncNow(Exactly):
    quick: bool = False


@router.post('/sync')
async def sync(db: Db, b: SyncNow | None = None):
    await sync_now(db, everything=not (b and b.quick))
    return await status_of(db)


@router.get('/calendars')
async def calendars(db: Db):
    """Every calendar of the account, and whether PA shows it."""
    a = await read_account(db)
    if not a or not a.client or not a.refresh:
        raise Problem(409, 'Google Calendar is not connected')
    try:
        async with Google(a.client, a.refresh) as google:
            every = await list_calendars(google)
    except GoogleError as e:
        raise Problem(502, e.message) from None
    on = {r['google_id']: r['sync'] for r in await db.rows('select google_id, sync from pl_google_calendar')}
    found = [{'id': g['id'], 'name': (as_ := calendar_from(g))['name'], 'color': as_['color'], 'primary': bool(g.get('primary')), 'writable': may_change(g),
              'sync': on.get(g['id'], False)} for g in every]
    return sorted(found, key=lambda c: (not c['primary'], not c['writable'], c['name'].casefold()))


class Choice(Exactly):
    id: Annotated[str, Field(min_length=1, max_length=500)]
    sync: bool


@router.patch('/calendars')
async def choose_calendar(b: Choice, db: Db):
    calendar = await db.value('select id from pl_calendar where google_id=$1', b.id)
    if not b.sync and calendar:
        await sync_now(db)  # what was changed here goes to Google first
        if await db.value('select count(*) from pl_event where calendar_id=$1 and version is distinct from sent', calendar):
            raise Problem(409, 'Some changes in this calendar have not reached Google yet. Please try again in a minute.')
    async with db.transaction() as t:
        await t.run('insert into pl_google_calendar values ($1,$2) on conflict (google_id) do update set sync=excluded.sync', b.id, b.sync)
        if not b.sync and calendar:
            await keep_one(t, calendar)
            await t.run('delete from pl_calendar where id=$1', calendar)
    tell(db, meta=True, events=True, by='google')
    if b.sync:
        await sync_now(db)
    return await status_of(db)


class Leave(Exactly):
    keep: bool


@router.post('/disconnect')
async def disconnect(b: Leave, db: Db):
    """`keep`: PA goes on with a copy of its own. Nothing changes in Google."""
    a = await read_account(db)
    await stop(db)
    try:
        async with db.transaction() as t:
            if b.keep:
                await t.run('delete from pl_event where deleted_at is not null and calendar_id in (select id from pl_calendar where google_id is not null)')
                await t.run(f'''update pl_event set {", ".join(f"{name}=null" for name in NOTHING)}, google_info=null, google_error=null, sent=null
                    where google_id is not null or google_error is not null''')
                await t.run('update pl_calendar set google_id=null, google_base=null, sync_token=null, synced_at=null, writable=true where google_id is not null')
            else:
                await t.run('delete from pl_calendar where google_id is not null')
            await t.run("insert into pl_calendar(name, color) select 'Personal', '#257de0' where not exists (select 1 from pl_calendar where writable)")
            await t.run('delete from pl_google_calendar')
            await t.run("update pl_google set refresh=null, scopes='', email=null, listed_at=null, synced_at=null, problem=null, message=null")
    finally:
        await start(db)
    if a and a.refresh:
        await revoke(a.refresh)
    tell(db, meta=True, events=True, by='google')
    return OK


# Changes that Google did not take

class Refused(Exactly):
    event: whole(1, 2**53)


@router.post('/retry')
async def retry(b: Refused, db: Db):
    await db.run('update pl_event set google_error=null, sent=null where (id=$1 or series_id=$1) and google_error is not null', b.event)
    tell(db, events=True)
    return OK


@router.post('/revert')
async def revert(b: Refused, db: Db):
    """Forgets the change, and shows the event as Google has it."""
    async with db.transaction() as t:
        rows = await read_events(t, 'where (id=$1 or series_id=$1) and google_error is not null for update', b.event)
        if not rows:
            raise Problem(404, 'This has been settled already')
        for r in rows:
            if not r.google_base:
                raise Problem(409, 'Google does not have this event. You can delete it, or move it to another calendar.')
            await put(t, r.id, columns_of(r.google_base, r.time_zone) | {'google_error': None, 'deleted_at': None, 'version': r.version + 1, 'sent': r.version + 1},
                      ', changed_at=now()')
    tell(db, events=True, by='google')
    return OK


# Coming back from Google

async def visitor(request: Request) -> HTMLResponse | None:
    """Google sends the browser to PA's own address with a code. Nobody is signed in there, but the address holds a secret
    that PA gave out a moment ago."""
    state, code, error = (request.query_params.get(name) for name in ('state', 'code', 'error'))
    if state is None or (code is None and error is None):
        return None
    visit = visit_of(state)
    if not visit:
        return _page(400, 'This link has been used already', 'Go back to PA and choose “Sign in with Google” again.')
    if code is None:
        return _page(200, 'Nothing was connected', 'You did not let PA see your calendar. You can try again in PA at any time.'
                     if error == 'access_denied' else f'Google answered “{error[:100]}”. Please try again in PA.')
    try:
        email = await _arrive(visit, code)
    except GoogleError as e:
        return _page(200, 'Nothing was connected', e.message + ('' if e.message[-1] in '.!?' else '.') + ' You can try again in PA.')
    return _page(200, 'Google Calendar is connected', (f'PA now works with {email}. ' if email else '') + 'You can close this tab and go back to PA.')


async def _arrive(visit: Visit, code: str) -> str | None:
    db = visit.db
    a = await read_account(db)
    if not a or not a.client:
        raise GoogleError('refused', 'PA no longer has the file from Google')
    tokens = await finish_visit(visit, a.client, code)
    refresh, scopes = tokens.get('refresh_token'), str(tokens.get('scope') or '')
    if not isinstance(refresh, str) or not refresh or any(s not in scopes.split() for s in NEEDED):
        raise GoogleError('refused', 'PA needs both permissions: please tick every box in Google')
    email = None
    try:
        async with Google(a.client, refresh, tokens=tokens) as google:
            email = (await google.get('/users/me/calendarList/primary')).get('id')
    except GoogleError as e:
        if e.problem != 'api_off':  # PA says so on its own screen
            raise
    if a.email and email and a.email != email:
        await revoke(refresh)
        raise GoogleError('refused', f'This is {email}, but PA works with {a.email}. To change the account, disconnect in PA first')
    await db.run('update pl_google set refresh=$1, scopes=$2, problem=null, message=null', seal_here(refresh), scopes)
    beside(sync_now(db))
    tell(db, meta=True)
    return email


def _page(status: int, title: str, text: str) -> HTMLResponse:
    return HTMLResponse(f'''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>{escape(title)} · PA</title>
<style>:root{{color-scheme:light dark}}body{{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 -apple-system,system-ui,sans-serif;background:light-dark(#f8f8f8,#0f0f0f);color:light-dark(#171717,#f0f0f0)}}main{{max-width:22rem;margin:1rem;padding:2rem;border-radius:12px;background:light-dark(#fff,#1c1c1c);box-shadow:0 1px 4px #0002;text-align:center}}h1{{font-size:18px;margin:0 0 .5rem}}p{{margin:0;color:light-dark(#525252,#a8a8a8)}}</style>
<main><h1>{escape(title)}</h1><p>{escape(text)}</p></main></html>''', status, {'cache-control': 'no-store'})
