"""Moments and time zones. A moment is counted in milliseconds from 1970, as browsers do.

"Wall" times are what a clock on the wall shows, written as if it were UTC.
"""

import re
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from .days import CYCLE, date_of

SECOND = 1000
MINUTE = 60 * SECOND
DAY = 1440 * MINUTE

_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
_EARLIEST = -62_135_000_000  # in the year 1, where Python's calendar begins


@lru_cache(maxsize=256)
def _clock(zone: str) -> ZoneInfo | None:
    try:
        return ZoneInfo(zone)
    except (KeyError, ValueError, OSError):
        return None


def is_zone(zone: str) -> bool:
    return _clock(zone) is not None


def _ahead(at: int, zone: str) -> int:
    """How far the clocks there are ahead of UTC at a moment."""
    if zone == 'UTC':
        return 0
    seconds = at // SECOND
    seconds = seconds % (CYCLE * 86_400) if seconds > CYCLE * 86_400 else max(seconds, _EARLIEST)
    return datetime.fromtimestamp(seconds, _clock(zone)).utcoffset() // timedelta(milliseconds=1)


def wall(at: int, zone: str) -> int:
    return at + _ahead(at, zone)


def instant(time: int, zone: str) -> int:
    """The moment a wall time happens. When clocks go forward it moves on by the skipped hour; when they go back it is
    the first of the two."""
    early, late = _ahead(time - DAY, zone), _ahead(time + DAY, zone)
    for ahead in (early, late):
        if _ahead(time - ahead, zone) == ahead:
            return time - ahead
    return time - early


# As text

_MOMENT = re.compile(r'\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)', re.A)


def ms(at: datetime) -> int:
    return (at - _EPOCH) // timedelta(milliseconds=1)


def moment(text: str) -> int:
    """From 2026-12-25T10:00:00+05:30."""
    if not _MOMENT.fullmatch(text):
        raise ValueError(f'not a moment: {text}')
    return ms(datetime.fromisoformat(text))


def iso(at: int) -> str:
    """2026-12-25T04:30:00.000Z, as browsers write it."""
    day, rest = divmod(at, DAY)
    seconds, left = divmod(rest, SECOND)
    return f'{date_of(day)}T{seconds // 3600:02}:{seconds // 60 % 60:02}:{seconds % 60:02}.{left:03}Z'


def plain(at: int) -> str:
    """The same without the part after the seconds."""
    return iso(at)[:-5] + 'Z'
