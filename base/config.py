"""PA's settings. The defaults suit one person on one Mac; .env.example lists what can be changed."""

import getpass
import os
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent


def _environment() -> dict[str, str]:
    """The lines of .env, if there is one. What the environment itself says goes first."""
    lines = {}
    file = ROOT / '.env'
    if file.is_file():
        for line in file.read_text(encoding='utf-8').splitlines():
            name, given, value = line.partition('=')
            if given and not name.strip().startswith('#'):
                lines[name.strip()] = value.strip().strip('\'"')
    return lines | os.environ


@dataclass
class Config:
    #: A connection that may create databases and roles.
    admin_url: str
    control_db: str
    db_prefix: str
    host: str
    port: int
    allowed_hosts: list[str]
    secure_cookie: bool
    #: Set by the Mac app: the server ends when the app does.
    exit_with_parent: bool
    #: Opens what PA keeps sealed in a database. It stays on this computer, so a copy of the database alone gives nothing away.
    key_file: Path
    #: Tests may name a stand-in for Google; PA itself always talks to the real one.
    google_url: str | None
    session_hours: int = 12


def _read(env: dict[str, str]) -> Config:
    control_db = env.get('PA_CONTROL_DB', 'pa_control')
    trial = control_db.startswith('patest_')  # databases to try things out on, never the real ones
    # Tests create and delete databases, so while they run only throw-away names will do.
    if not trial and ('pytest' in sys.modules or 'PYTEST_VERSION' in env):
        raise RuntimeError('Tests must not touch the real databases. conftest.py names others before anything from PA is loaded.')
    own_folder = Path.home() / ('Library/Application Support/PA' if sys.platform == 'darwin' else '.config/pa')
    user = quote(env.get('PGUSER') or getpass.getuser(), safe='')
    return Config(
        admin_url=env.get('PA_ADMIN_URL') or f'postgres://{user}@localhost:5432/postgres',
        control_db=control_db,
        db_prefix=env.get('PA_DB_PREFIX', 'pa_'),
        host=env.get('PA_HOST', '127.0.0.1'),
        port=int(env.get('PA_PORT', '4400')),
        allowed_hosts=[h.strip().lower() for h in env.get('PA_ALLOWED_HOSTS', 'localhost,127.0.0.1,[::1]').split(',')],
        secure_cookie=env.get('PA_SECURE_COOKIE') == '1',
        exit_with_parent=env.get('PA_EXIT_WITH_PARENT') == '1',
        key_file=Path(tempfile.gettempdir(), f'{control_db}.key') if trial else own_folder / 'secret.key',
        google_url=env.get('PA_GOOGLE_URL') if trial else None,
    )


config = _read(_environment())
