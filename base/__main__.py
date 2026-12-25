"""Starts PA: python -m base"""

import asyncio
import logging
import os
import select
import sys
import threading
import time

import psycopg
import uvicorn

from .app import create_app
from .config import config
from .db import ending, init_control


def _app_has_gone(wait: float | None = 0) -> bool:
    """The Mac app keeps PA's input open and never writes to it. It closes when the app ends, even after a crash."""
    return bool(select.select([0], [], [], wait)[0])


def _end_with_the_app(server: uvicorn.Server):
    _app_has_gone(wait=None)
    ending.set()
    server.should_exit = True
    time.sleep(3)
    os._exit(0)  # whatever it is still waiting for


async def main() -> int:
    logging.basicConfig(format='%(asctime)s %(message)s')  # warnings and errors
    server = uvicorn.Server(uvicorn.Config(
        create_app(), host=config.host, port=config.port, log_level='warning', access_log=False, server_header=False,
        proxy_headers=False, ws='none', timeout_graceful_shutdown=1))
    if config.exit_with_parent:
        if _app_has_gone():
            return 0
        threading.Thread(target=_end_with_the_app, args=(server,), daemon=True).start()
    try:
        await init_control()
    except psycopg.OperationalError as e:
        print(f'Could not reach PostgreSQL: {str(e).strip()}\nIs it running? See PA_ADMIN_URL in .env.example.', file=sys.stderr)
        return 1
    print(f'PA is running at http://localhost:{config.port}', flush=True)
    await server.serve()
    os._exit(0)  # everything is closed. Without this, PA would wait for whatever a thread is still busy with


if __name__ == '__main__':
    sys.exit(asyncio.run(main()))
