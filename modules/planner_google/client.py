"""Talks to Google: signing in, and asking the Calendar API politely."""

import asyncio
import json
import random
import re
import secrets
import time
from base64 import urlsafe_b64encode
from dataclasses import asdict, dataclass
from datetime import datetime
from hashlib import sha256
from typing import Any, Literal
from urllib.parse import urlencode

import httpx

from base.config import config
from base.crypto import open_here, seal_here
from base.db import Database
from base.web import Problem, storable


def _addresses() -> tuple[str, str, str, str]:
    """Signing in, passes, ending it, and the Calendar API. Tests have a stand-in for all of them."""
    if fake := config.google_url:
        return f'{fake}/auth', f'{fake}/token', f'{fake}/revoke', f'{fake}/calendar/v3'
    return ('https://accounts.google.com/o/oauth2/v2/auth', 'https://oauth2.googleapis.com/token', 'https://oauth2.googleapis.com/revoke',
            'https://www.googleapis.com/calendar/v3')


#: To read and change events, and to see which calendars there are.
NEEDED = ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly']

#: offline: no way to Google now. signed_out: somebody has to sign in again. no_key: Google has deleted the key PA was
#: given. api_off: the Calendar API is not turned on for this PA. busy: Google asks to slow down. These end a whole round.
_ENDS = ('offline', 'signed_out', 'no_key', 'api_off', 'busy')
#: The others are about one request. stale: changed there since.
type Trouble = Literal['offline', 'signed_out', 'no_key', 'api_off', 'busy', 'stale', 'gone', 'exists', 'refused']


class GoogleError(Exception):
    def __init__(self, problem: Trouble, message: str):
        super().__init__(message)
        self.problem, self.message = problem, message

    @property
    def ends_round(self) -> bool:
        return self.problem in _ENDS


# The key file and the account

@dataclass(frozen=True)
class Client:
    """What Google calls a client: this PA, as its owner has registered it."""
    id: str
    secret: str
    project: str


def read_client(file: Any) -> Client:
    """Reads the file that Google offers for download after creating a client."""
    if isinstance(file, dict) and 'web' in file:
        raise Problem(400, 'This file is for a website. In Google, create a client of the type “Desktop app” and use its file.')
    inside = file.get('installed') if isinstance(file, dict) else None
    inside = inside if isinstance(inside, dict) else {}
    id, secret, project = (inside.get(name, '') for name in ('client_id', 'client_secret', 'project_id'))
    if not (isinstance(id, str) and re.fullmatch(r'[\w.-]{1,200}\.apps\.googleusercontent\.com', id, re.A)
            and isinstance(secret, str) and (secret == '' or 5 <= len(secret) <= 200)
            and isinstance(project, str) and re.fullmatch(r'[\w:.-]{0,100}', project, re.A)):
        raise Problem(400, 'This is not the file from Google. Its name begins with “client_secret”.')
    return Client(id, secret, project)


@dataclass
class Account:
    client: Client | None
    refresh: str | None  # the way in
    scopes: list[str]
    email: str | None
    listed_at: datetime | None
    synced_at: datetime | None
    problem: str | None
    message: str | None


async def read_account(db: Database) -> Account | None:
    row = await db.one('select client, refresh, scopes, email, listed_at, synced_at, problem, message from pl_google')
    if not row:
        return None
    client = open_here(row['client'])
    return Account(**row | {'client': Client(**json.loads(client)) if client else None, 'refresh': row['refresh'] and open_here(row['refresh']),
                            'scopes': row['scopes'].split()})


async def save_client(db: Database, client: Client):
    known = await read_account(db)
    same = known and known.client and known.client.id == client.id
    await db.run(f'''insert into pl_google(client) values ($1) on conflict (one) do update
        set client=excluded.client, {'' if same else 'refresh=null, '}problem=null, message=null''', seal_here(json.dumps(asdict(client))))


# Signing in

@dataclass(frozen=True)
class Visit:
    """Somebody on the way to Google and back."""
    db: Database
    verifier: str
    back: str
    until: float


_visits: dict[str, Visit] = {}


def sign_in_url(db: Database, client: Client, back: str, email: str | None) -> str:
    """Where to send somebody to say yes. Google brings them back to `back` with a code."""
    now = time.monotonic()
    for state in [state for state, v in _visits.items() if v.until < now]:
        del _visits[state]
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    _visits[state] = Visit(db, verifier, back, now + 15 * 60)
    challenge = urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip('=')
    return f'{_addresses()[0]}?' + urlencode({
        'client_id': client.id, 'redirect_uri': back, 'response_type': 'code', 'scope': ' '.join(NEEDED), 'state': state,
        'code_challenge': challenge, 'code_challenge_method': 'S256', 'access_type': 'offline', 'prompt': 'consent'} | ({'login_hint': email} if email else {}))


def visit_of(state: str) -> Visit | None:
    """Each visit counts once, and only for a while."""
    visit = _visits.pop(state, None)
    return visit if visit and visit.until >= time.monotonic() else None


# Requests

def _line() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=30, trust_env=False)


async def _ask(http: httpx.AsyncClient, method: str, url: str, stop: asyncio.Event | None = None, **more) -> httpx.Response:
    """Ends early when `stop` is set."""
    asking = asyncio.ensure_future(http.request(method, url, **more))
    stopped = [asyncio.ensure_future(stop.wait())] if stop else []
    try:
        await asyncio.wait([asking, *stopped], timeout=30, return_when=asyncio.FIRST_COMPLETED)
        if asking.done() and not (answer := asking.result()).is_redirect:
            return answer
    except httpx.HTTPError:
        pass
    finally:
        for task in (asking, *stopped):
            task.cancel()
    raise GoogleError('offline', 'Google cannot be reached')


def _json(answer: httpx.Response) -> dict:
    try:
        said = storable(answer.json())
    except ValueError:
        return {}
    return said if isinstance(said, dict) else {}


async def _ask_for_tokens(http: httpx.AsyncClient, client: Client, stop: asyncio.Event | None = None, **more) -> dict:
    secret = {'client_secret': client.secret} if client.secret else {}
    answer = await _ask(http, 'POST', _addresses()[1], stop, data={'client_id': client.id} | secret | more)
    said = _json(answer)
    if answer.is_success and isinstance(said.get('access_token'), str):
        return said
    if answer.status_code >= 500 or answer.status_code == 429:
        raise GoogleError('busy', 'Google is busy at the moment')
    if said.get('error') in ('invalid_client', 'unauthorized_client', 'deleted_client'):
        raise GoogleError('no_key', 'Google no longer knows the key you gave PA. Please make a new one.')
    raise GoogleError('signed_out', 'Google asks you to sign in again')


def _pass_ends(tokens: dict) -> float:
    return time.monotonic() + int(tokens.get('expires_in') or 0) - 120


class Google:
    """One signed-in account. The short-lived pass is kept in memory only and renewed when it runs out."""

    def __init__(self, client: Client, refresh: str, stop: asyncio.Event | None = None, tokens: dict | None = None):
        self._client, self._refresh, self._stop = client, refresh, stop
        self._http = _line()
        self._pass = tokens['access_token'] if tokens else ''
        self._until = _pass_ends(tokens) if tokens else 0

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        await self.close()

    async def close(self):
        await self._http.aclose()

    async def get(self, path: str, **query) -> dict:
        return await self.send('GET', path, query)

    async def send(self, method: str, path: str, query: dict | None = None, body: dict | None = None, etag: str | None = None) -> dict:
        query = {name: v for name, v in (query or {}).items() if v is not None}
        turn, renewed = 0, False
        while True:
            if self._until < time.monotonic():
                tokens = await _ask_for_tokens(self._http, self._client, self._stop, grant_type='refresh_token', refresh_token=self._refresh)
                self._pass, self._until = tokens['access_token'], _pass_ends(tokens)
            headers = {'authorization': f'Bearer {self._pass}'} | ({'if-match': etag} if etag else {})
            answer = await _ask(self._http, method, _addresses()[3] + path, self._stop, params=query, headers=headers, json=body)
            status = answer.status_code
            if answer.is_success:
                if status != 204 and not (said := _json(answer)):
                    raise GoogleError('offline', 'Google cannot be reached')
                return {} if status == 204 else said
            if status == 401 and not renewed:
                renewed, self._until = True, 0
                continue
            error = _refusal(answer)
            if error.problem != 'busy' or turn == 4 or (self._stop and self._stop.is_set()):
                raise error
            await self._pause(0.005 if config.google_url else 2**turn + random.random())
            turn += 1

    async def _pause(self, seconds: float):
        if not self._stop:
            await asyncio.sleep(seconds)
            return
        try:
            await asyncio.wait_for(self._stop.wait(), seconds)
        except TimeoutError:
            pass


def _refusal(answer: httpx.Response) -> GoogleError:
    """What Google means with an answer that is no yes."""
    said = _json(answer).get('error')
    said = said if isinstance(said, dict) else {}
    named = [str(d.get('reason') or '') for name in ('errors', 'details') for d in said.get(name) or [] if isinstance(d, dict)]
    reasons, status = ' '.join(named), answer.status_code
    if status == 401:
        return GoogleError('signed_out', 'Google asks you to sign in again')
    if status == 429 or status >= 500 or (status == 403 and re.search('rateLimit|quota', reasons, re.I)):
        return GoogleError('busy', 'Google is busy at the moment')
    if status == 403 and re.search('accessNotConfigured|SERVICE_DISABLED', reasons):
        return GoogleError('api_off', 'The Google Calendar API is not turned on yet')
    if status == 403 and re.search('insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT', reasons):
        return GoogleError('signed_out', 'PA may not see your calendar. Please sign in again and tick every box.')
    if status == 412:
        return GoogleError('stale', 'This was changed in Google in the meantime')
    if status in (404, 410):
        return GoogleError('gone', 'Google no longer has this')
    if status == 409:
        return GoogleError('exists', 'Google has this already')
    if 'forbiddenForNonOrganizer' in reasons:
        return GoogleError('refused', 'Only the person who made this event can change it')
    if message := said.get('message'):
        return GoogleError('refused', f'Google answered: “{str(message)[:300].removesuffix(".")}”')
    return GoogleError('refused', f'Google answered with error {status}')


async def finish_visit(visit: Visit, client: Client, code: str) -> dict:
    """Trades the code somebody came back with for a way in."""
    async with _line() as http:
        return await _ask_for_tokens(http, client, grant_type='authorization_code', code=code, code_verifier=visit.verifier, redirect_uri=visit.back)


async def revoke(refresh: str):
    """Google forgets that PA may see anything."""
    try:
        async with _line() as http:
            await _ask(http, 'POST', _addresses()[2], data={'token': refresh})
    except GoogleError:
        pass
