"""What every request goes through, and the tools modules make their addresses with."""

import asyncio
import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Request
from fastapi.encoders import ENCODERS_BY_TYPE
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.routing import APIRoute
from pydantic import AfterValidator, BaseModel, ConfigDict

from .config import config

log = logging.getLogger('pa')

MB = 2**20


def moment(at: datetime) -> str:
    """As browsers write it: 2026-12-25T04:30:00.000Z."""
    return at.astimezone(UTC).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


ENCODERS_BY_TYPE[datetime] = moment


class Problem(HTTPException):
    """Something to tell the person: an HTTP status and a message for them."""

    def __init__(self, status: int, message: str):
        super().__init__(status, message)


class Gate:
    """In front of everything else, whatever is asked for."""

    HEADERS = {
        'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; "
                                   "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'cross-origin-resource-policy': 'same-origin',
        'cross-origin-opener-policy': 'same-origin',
    }

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            await self.app(scope, receive, send)
            return
        extra = self.HEADERS | ({'cache-control': 'no-store'} if scope['path'].startswith('/api/') else {})

        async def with_headers(message):
            if message['type'] == 'http.response.start':
                given = {name.lower() for name, _ in message['headers']}
                message['headers'] = [*message['headers'], *((n.encode(), v.encode()) for n, v in extra.items() if n.encode() not in given)]
            await send(message)

        request = Request(scope)
        answer = self.app
        # Rejecting unknown host names stops DNS-rebinding attacks on a local server.
        if host_of(request) not in config.allowed_hosts:
            answer = PlainTextResponse('Host not allowed', 403)
        # A custom header cannot be sent from another website without CORS approval, which PA never gives.
        elif request.method not in ('GET', 'HEAD') and request.headers.get('x-pa') != '1':
            answer = JSONResponse({'error': 'Request blocked'}, 403)
        try:
            await answer(scope, receive, with_headers)
        except Exception:  # a mistake of PA's own. "Something went wrong" has been said already: this is for the log
            log.exception('%s %s', request.method, request.url.path)


def host_of(request: Request) -> str:
    """The name PA was opened with, without the port."""
    return re.sub(r':\d+$', '', request.headers.get('host', '').lower())


async def read(request: Request, limit: int) -> bytes:
    """What was sent, unless it is more than `limit` bytes."""
    parts, size = [], 0
    async for part in request.stream():
        size += len(part)
        if size > limit:
            raise Problem(413, f'That is more than {limit // MB} MB')
        parts.append(part)
    return b''.join(parts)


def storable(value):
    """PostgreSQL stores neither the character 0 nor half of an emoji, which pasted text may hold."""
    if isinstance(value, str):
        return value.replace('\0', '').encode('utf-16-le', 'surrogatepass').decode('utf-16-le', 'replace')
    if isinstance(value, list):
        return [storable(v) for v in value]
    if isinstance(value, dict):
        return {storable(k): storable(v) for k, v in value.items()}
    return value


def _not_a_number(name: str):
    raise Problem(400, f'{name} is not a number')


class _Request(Request):
    async def body(self) -> bytes:
        if not hasattr(self, '_body'):
            self._body = await read(self, 2 * MB)
        return self._body

    async def json(self):
        if not hasattr(self, '_json'):
            self._json = storable(json.loads(await self.body(), parse_constant=_not_a_number))
        return self._json


class _Route(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def limited(request: Request):
            return await handle(_Request(request.scope, request.receive))
        return limited


class Router(APIRouter):
    """A module's addresses: `router = Router()`, then `@router.get('/cards')` and so on."""

    def __init__(self, **more):
        super().__init__(route_class=_Route, **more)


class Body(BaseModel):
    """What a request has to bring. Anything else in it is ignored."""
    model_config = ConfigDict(strict=True)


class Exactly(Body):
    """The same, but anything else is refused."""
    model_config = ConfigDict(extra='forbid')


def rule(test: Callable, message: str) -> AfterValidator:
    """A rule for a value, with the words people see when it is broken."""
    def check(value):
        if not test(value):
            raise ValueError(message)
        return value
    return AfterValidator(check)


# Guessing passwords

WINDOW = 5 * 60
MAX_FAILS = 5
_attempts: dict[str, list[float]] = {}  # how often it failed, and until when that counts


async def guarded[T](key: str, check: Callable[[], Awaitable[T | None]], failure: str) -> T:
    """Runs a check of somebody's password. Five wrong ones lock the key for five minutes."""
    now = time.monotonic()
    if len(_attempts) > 5000:
        for k in [k for k, (_, until) in _attempts.items() if until < now]:
            del _attempts[k]
    known = _attempts.get(key)
    if known is None or known[1] < now:
        known = _attempts[key] = [0, now + WINDOW]
    if known[0] >= MAX_FAILS:
        raise Problem(429, 'Too many attempts. Please wait five minutes and try again.')
    known[0] += 1  # counted before the slow check, so that guesses side by side cannot slip through
    known[1] = now + WINDOW
    found = await check()
    if found is None:
        raise Problem(401, failure)
    _attempts.pop(key, None)
    return found


def visitor_of(request: Request) -> str:
    return request.client.host if request.client else 'unknown'


# Work beside the requests

_beside: set[asyncio.Task] = set()


def beside(work: Awaitable):
    """Goes on with something without waiting for it."""
    task = asyncio.ensure_future(work)
    _beside.add(task)
    task.add_done_callback(_beside.discard)
    return task
