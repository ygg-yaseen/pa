"""Calendar days as numbers counted from 1970-01-01, so that the next day is always one more."""

from calendar import monthrange
from datetime import date

EPOCH = date(1970, 1, 1).toordinal()
#: After 400 years the calendar begins again, weekdays included. That is how days far beyond the year 9999 are worked out.
CYCLE = 146_097


def day_of(text: str) -> int:
    """From 2026-12-25."""
    return date.fromisoformat(text).toordinal() - EPOCH


def day_at(year: int, month: int, day: int) -> int:
    cycles, year = divmod(year, 400)
    return date(year + 400, month, day).toordinal() - EPOCH + (cycles - 1) * CYCLE


def ymd(day: int) -> tuple[int, int, int]:
    cycles, left = divmod(day, CYCLE)
    d = date.fromordinal(left + EPOCH)
    return d.year + cycles * 400, d.month, d.day


def date_of(day: int) -> str:
    return '{:04}-{:02}-{:02}'.format(*ymd(day))


def weekday(day: int) -> int:
    """0 is Sunday."""
    return (day + 4) % 7


def month_length(year: int, month: int) -> int:
    return monthrange(year % 400 + 400, month)[1]
