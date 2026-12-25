"""How values travel between Python and PostgreSQL.

Going in, a value has no type of its own: PostgreSQL works it out from the place it is used in, as it does for a
quoted literal in a query. Coming out, a day is text such as '2026-12-25', a time is text such as '09:30:00', a
moment is a datetime in UTC, and amounts are numbers.
"""

import json
from datetime import UTC, date, datetime, time
from decimal import Decimal

import psycopg
from psycopg.adapt import Dumper, Loader
from psycopg.types.string import TextLoader


def _text(value) -> str:
    match value:
        case bool():
            return 't' if value else 'f'
        case str():
            return value
        case datetime() | date() | time():
            return value.isoformat()
        case dict():
            return json.dumps(value, ensure_ascii=False)
        case list() | tuple() | set() | frozenset():
            return '{' + ','.join(map(_item, value)) + '}'
    return str(value)


def _item(value) -> str:
    """One value inside an array."""
    if value is None:
        return 'NULL'
    if isinstance(value, list | tuple):
        return _text(value)
    return '"' + _text(value).replace('\\', '\\\\').replace('"', '\\"') + '"'


class _Untyped(Dumper):
    oid = 0

    def dump(self, value):
        return _text(value).encode()


class _Number(Loader):
    def load(self, data):
        return float(bytes(data))


class _Moment(Loader):
    def load(self, data):
        return datetime.fromisoformat(bytes(data).decode()).astimezone(UTC)


for kind in (str, bool, int, float, Decimal, datetime, date, time, dict, list, tuple, set, frozenset):
    psycopg.adapters.register_dumper(kind, _Untyped)
psycopg.adapters.register_loader('numeric', _Number)
psycopg.adapters.register_loader('timestamptz', _Moment)
psycopg.adapters.register_loader('date', TextLoader)
psycopg.adapters.register_loader('time', TextLoader)
psycopg.adapters.register_loader('uuid', TextLoader)
