"""Forgotten password: python -m base.reset_password <database>

Needs the PostgreSQL admin connection, so only someone in control of the server can run it.
"""

import asyncio
import getpass
import sys

from .crypto import seal_with_password, token
from .db import close_control, control, init_control, set_role_password


async def main(name: str) -> int:
    await init_control()
    try:
        login = await control.value('select login from tenant where name=$1', name)
        if not login:
            print('Usage: python -m base.reset_password <database>   (no database with that name)', file=sys.stderr)
            return 1
        password = getpass.getpass(f'New password for "{login}" on "{name}" (at least 10 characters, not shown): ')
        if len(password) < 10:
            print('Too short, nothing changed.', file=sys.stderr)
            return 1
        if getpass.getpass('Once more: ') != password:
            print('Those two were not the same, nothing changed.', file=sys.stderr)
            return 1
        secret = token()
        await set_role_password(name, secret)
        await control.run('update tenant set secret=$2 where name=$1', name, await seal_with_password(password, secret))
        await control.run('delete from session where tenant=$1', name)
        print('Password changed. Restart PA if it is running, then sign in.')
        return 0
    finally:
        await close_control()


if __name__ == '__main__':
    sys.exit(asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else '')))
