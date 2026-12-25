"""Starts PA: python -m base"""

import asyncio
import logging
import os
import sys
import threading

import psycopg
import uvicorn

from .app import create_app
from .config import config
from .db import init_control


async def main() -> int:
    logging.basicConfig(format='%(asctime)s %(message)s')  # warnings and errors
    try:
        await init_control()
    except psycopg.OperationalError as e:
        print(f'Could not reach PostgreSQL: {str(e).strip()}\nIs it running? See PA_ADMIN_URL in .env.example.', file=sys.stderr)
        return 1
    server = uvicorn.Server(uvicorn.Config(
        create_app(), host=config.host, port=config.port, log_level='warning', access_log=False, server_header=False,
        proxy_headers=False, ws='none', timeout_graceful_shutdown=1))
    if config.exit_with_parent:
        # The Mac app keeps this input open, so it ends when the app does, even after a crash.
        def wait():
            sys.stdin.buffer.read()
            server.should_exit = True
        threading.Thread(target=wait, daemon=True).start()
    print(f'PA is running at http://localhost:{config.port}', flush=True)
    await server.serve()
    os._exit(0)  # everything is closed. Without this, PA would wait for whatever a thread is still busy with


if __name__ == '__main__':
    sys.exit(asyncio.run(main()))
