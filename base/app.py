"""Puts PA together: the gate in front, the base's and the modules' addresses, and the pages."""

from contextlib import asynccontextmanager

import psycopg
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from .config import ROOT
from .db import control, ending, init_control
from .modules import Module, modules
from .routes import router, visitors
from .sessions import SignedIn
from .store import close_all
from .web import Gate, Problem, beside

PAGES = ROOT / 'dist'


def _only_while_on(module: Module):
    """In front of a module's addresses."""
    async def check(session: SignedIn, request: Request):
        if module.id not in session.open.on:
            raise Problem(403, f'Enable {module.name} in the App Store first')
        yield
        if request.method != 'GET':
            beside(session.open.changed(module))
    return check


class _Pages(StaticFiles):
    """The built screens. Any address that is not a file gets the page itself, which finds its own way from there."""

    async def get_response(self, path, scope):
        try:
            answer = await super().get_response(path, scope)
        except HTTPException as e:
            if e.status_code != 404 or path.startswith(('api/', 'assets/')):
                raise
            answer = await super().get_response('index.html', scope)
        # The names of files in assets/ change with what is in them; everything else is asked for again.
        answer.headers['cache-control'] = 'public, max-age=31536000, immutable' if path.startswith('assets/') else 'no-cache'
        return answer


def _refused(e: psycopg.Error) -> tuple[int, str] | None:
    """What PostgreSQL found wrong with a value somebody gave."""
    if ending.is_set():
        return 503, 'PA is ending'
    state = e.sqlstate or ''
    if state == '23505':
        return 409, 'That already exists'
    if state == '23503':
        return 409, 'That refers to something that no longer exists'
    if state == '23514' or state.startswith('22'):
        return 400, 'One of the values is not valid'
    return None


@asynccontextmanager
async def _life(_):
    if control.db is None:
        await init_control()
    yield
    await close_all()


def create_app() -> Gate:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=_life)

    @app.exception_handler(HTTPException)
    async def problem(_, e: HTTPException):
        return JSONResponse({'error': 'Not found' if e.detail == 'Not Found' else e.detail}, e.status_code)

    @app.exception_handler(RequestValidationError)
    async def not_valid(_, e: RequestValidationError):
        first = e.errors()[0]
        if first['loc'][0] == 'path':  # an address with something else than a number where an id belongs
            return JSONResponse({'error': 'Not found'}, 404)
        said = first['msg'].removeprefix('Value error, ')
        where = '.'.join(str(part) for part in first['loc'][1:])
        ours = not where or first['type'] in ('value_error', 'number')  # in words for people; pydantic's own need the name of the field
        return JSONResponse({'error': said if ours else f'{where}: {said}'}, 400)

    @app.exception_handler(psycopg.Error)
    async def database_error(_, e: psycopg.Error):
        if known := _refused(e):
            return JSONResponse({'error': known[1]}, known[0])
        raise e

    @app.exception_handler(Exception)
    async def mistake(*_):  # the gate writes what happened to the log
        return JSONResponse({'error': 'Something went wrong on the server'}, 500)

    app.include_router(visitors, prefix='/api')
    app.include_router(router, prefix='/api')
    for m in modules:
        if m.router:
            app.include_router(m.router, prefix=f'/api/apps/{m.id}', dependencies=[Depends(_only_while_on(m))])

    @app.get('/')
    async def start(request: Request):
        for m in modules:
            if answer := await m.hook('visitor')(request):
                return answer
        if not PAGES.is_dir():
            raise Problem(404, 'The screens have not been built yet: npm run build')
        return FileResponse(PAGES / 'index.html', headers={'cache-control': 'no-cache'})
    if PAGES.is_dir():
        app.mount('/', _Pages(directory=PAGES))
    return Gate(app)
