"""Repeat rules in the iCalendar form that Google Calendar uses, such as FREQ=WEEKLY;BYDAY=MO,FR."""

import re
from collections.abc import Iterable
from dataclasses import dataclass, replace
from functools import lru_cache
from typing import NamedTuple

from .days import date_of, day_at, day_of, month_length, weekday, ymd

CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']


class ByDay(NamedTuple):
    nth: int  # 2 is the second one, -1 the last one, 0 every one
    day: int


@dataclass(frozen=True)
class Rule:
    freq: str
    interval: int = 1
    count: int | None = None
    until: str | None = None  # as written: 20261225, or 20261225T042959Z. The last moment the rule may reach
    by_day: tuple[ByDay, ...] = ()
    by_month_day: tuple[int, ...] = ()
    by_month: tuple[int, ...] = ()
    by_year_day: tuple[int, ...] = ()
    by_week_no: tuple[int, ...] = ()
    by_set_pos: tuple[int, ...] = ()
    week_start: int = 1


#: name of the field, the most a number may be, and whether it may count from the end
_LISTS = {'BYMONTHDAY': ('by_month_day', 31, True), 'BYMONTH': ('by_month', 12, False), 'BYYEARDAY': ('by_year_day', 366, True),
          'BYWEEKNO': ('by_week_no', 53, True), 'BYSETPOS': ('by_set_pos', 366, True)}


def until_date(until: str) -> str:
    return f'{until[:4]}-{until[4:6]}-{until[6:8]}'


def _numbers(value: str) -> list[int] | None:
    found = value.split(',')
    return list(map(int, found)) if all(re.fullmatch(r'[+-]?[0-9]{1,6}', n) for n in found) else None


def parse_rule(text: str) -> Rule | None:
    """None for a rule that is wrong or that PA cannot follow, such as every hour."""
    text = re.sub(r'^RRULE:', '', text.strip(), flags=re.I).upper()
    parts = {key: value for key, value, *_ in (f'{part}='.split('=') for part in text.split(';') if part)}
    if parts.get('FREQ') not in ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'):
        return None
    found = {'freq': parts['FREQ']}
    for key, value in parts.items():
        numbers = _numbers(value)
        if key in ('INTERVAL', 'COUNT'):
            if not numbers or len(numbers) > 1 or not 1 <= numbers[0] <= 100_000:
                return None
            found[key.lower()] = numbers[0]
        elif key == 'UNTIL':
            if not re.fullmatch(r'[0-9]{8}(T([01][0-9]|2[0-3])([0-5][0-9]){2}Z?)?', value):
                return None
            try:
                day_of(until_date(value))
            except ValueError:
                return None
            found['until'] = value
        elif key == 'WKST':
            if value not in CODES:
                return None
            found['week_start'] = CODES.index(value)
        elif key == 'BYDAY':
            named = [re.fullmatch(r'([+-]?[0-9]{1,2})?(SU|MO|TU|WE|TH|FR|SA)', v) for v in value.split(',')]
            if not all(named):
                return None
            found['by_day'] = tuple(ByDay(int(m[1] or 0), CODES.index(m[2])) for m in named)
        elif key in _LISTS:
            name, most, negative = _LISTS[key]
            if not numbers or any(n == 0 or abs(n) > most or (n < 0 and not negative) for n in numbers):
                return None
            found[name] = tuple(numbers)
        elif key.startswith('BY') and ',' in value:  # several times a day
            return None
    return Rule(**found)


def format_rule(r: Rule) -> str:
    parts = {
        'FREQ': r.freq, 'INTERVAL': r.interval if r.interval > 1 else '',
        'BYMONTH': r.by_month, 'BYWEEKNO': r.by_week_no, 'BYYEARDAY': r.by_year_day, 'BYMONTHDAY': r.by_month_day,
        'BYDAY': [f'{d.nth or ""}{CODES[d.day]}' for d in r.by_day], 'BYSETPOS': r.by_set_pos,
        'COUNT': r.count or '', 'UNTIL': '' if r.count else r.until or '', 'WKST': '' if r.week_start == 1 else CODES[r.week_start],
    }
    texts = {key: value if isinstance(value, str) else ','.join(map(str, value)) if isinstance(value, tuple | list) else str(value) for key, value in parts.items()}
    return ';'.join(f'{key}={value}' for key, value in texts.items() if value)


# Which days a rule falls on

def _pick[T](from_: list[T], places: Iterable[int]) -> list[T]:
    """1 is the first one, -1 the last one."""
    return [from_[n - 1 if n > 0 else n] for n in places if 1 <= abs(n) <= len(from_)]


def _named(by_day: tuple[ByDay, ...], first: int, last: int) -> list[int]:
    """Named weekdays between two days: every Monday, the second Monday or the last one."""
    out = []
    for nth, day in by_day:
        every = list(range(first + (day - weekday(first)) % 7, last + 1, 7))
        out += _pick(every, [nth]) if nth else every
    return out


def _in_month(r: Rule, year: int, month: int, start_date: int) -> list[int]:
    length, first = month_length(year, month), day_at(year, month, 1)
    dates = _pick(range(first, first + length), r.by_month_day if r.by_month_day or r.by_day else [start_date])
    if not r.by_day:
        return dates
    days = _named(r.by_day, first, first + length - 1)
    return [d for d in dates if d in days] if r.by_month_day else days


def _week_one(year: int, week_start: int) -> int:
    """The first day of week 1: the first week with at least four days in the year."""
    jan1 = day_at(year, 1, 1)
    begin = jan1 - (weekday(jan1) - week_start) % 7
    return begin if jan1 - begin <= 3 else begin + 7


def _on_date(r: Rule, day: int) -> bool:
    """Whether a day fits BYMONTH and BYMONTHDAY."""
    year, month, date = ymd(day)
    left = month_length(year, month) + 1
    return (not r.by_month or month in r.by_month) and (not r.by_month_day or any((n if n > 0 else left + n) == date for n in r.by_month_day))


def _on_weekday(r: Rule, day: int) -> bool:
    return not r.by_day or any(b.day == weekday(day) for b in r.by_day)


def _in_year(r: Rule, year: int, start: int) -> list[int]:
    _, start_month, start_date = ymd(start)
    first, last = day_at(year, 1, 1), day_at(year, 12, 31)
    if r.by_year_day:
        return [d for d in _pick(range(first, last + 1), r.by_year_day) if _on_date(r, d) and _on_weekday(r, d)]
    if r.by_week_no:
        one = _week_one(year, r.week_start)
        weeks = _pick(range(one, _week_one(year + 1, r.week_start), 7), r.by_week_no)
        return [d for w in weeks for d in range(w, w + 7) if _on_date(r, d) and (_on_weekday(r, d) if r.by_day else weekday(d) == weekday(start))]
    if r.by_day and not r.by_month and not r.by_month_day:
        return _named(r.by_day, first, last)
    months = r.by_month or (range(1, 13) if r.by_month_day else [start_month])
    return [d for m in months for d in _in_month(r, year, m, start_date)]


#: A rule that has not fitted for so many turns never will, such as one for 30 February.
_ENOUGH = 40_000


def _fitting(r: Rule, start: int, since: int, until: int) -> list[int]:
    """Days that fit the rule, from `start` on and between two days, in order."""
    out: list[int] = []
    near = max(since, start)
    (year, month, date), (near_year, near_month, _) = ymd(start), ymd(near)
    week = start - (weekday(start) - r.week_start) % 7
    # Without a count, nothing before `since` matters, so begin there.
    gap = {'DAILY': near - start, 'WEEKLY': (near - week) // 7, 'MONTHLY': (near_year - year) * 12 + near_month - month, 'YEARLY': near_year - year}[r.freq]
    turn = 0 if r.count else max(0, gap // r.interval - 1)
    left, idle = r.count, 0
    while idle < _ENOUGH:
        step = turn * r.interval
        turn += 1
        if r.freq == 'DAILY':
            begin = start + step
            days = [begin] if _on_date(r, begin) and _on_weekday(r, begin) else []
        elif r.freq == 'WEEKLY':
            begin = week + step * 7
            days = [begin + (d - r.week_start) % 7 for d in ([b.day for b in r.by_day] or [weekday(start)])]
            if r.by_month:
                days = [d for d in days if ymd(d)[1] in r.by_month]
        elif r.freq == 'MONTHLY':
            y, m = year + (month - 1 + step) // 12, (month - 1 + step) % 12 + 1
            begin = day_at(y, m, 1)
            days = [] if r.by_month and m not in r.by_month else _in_month(r, y, m, date)
        else:
            begin = day_at(year + step, 1, 1) - 7  # week 1 can begin in December
            days = _in_year(r, year + step, start)
        if begin > until:
            return out
        days = sorted(set(days))
        if r.by_set_pos:
            days = sorted(set(_pick(days, r.by_set_pos)))
        idle = 0 if days else idle + 1
        for d in days:
            if d < start:
                continue
            if d > until or left == 0:
                return out
            if left is not None:
                left -= 1
            if d >= since:
                out.append(d)
    return out


@lru_cache(maxsize=4096)
def last_day(r: Rule, start: int) -> int:
    """When a series with a count comes for the last time. Its first day always counts, even where the rule would skip it."""
    left = r.count if _fitting(replace(r, count=1), start, start, start) else r.count - 1
    days = _fitting(replace(r, count=left), start, start, start + 400_000) if left else []
    return days[-1] if days else start


def rule_days(r: Rule, start: int, since: int, until: int) -> list[int]:
    """The days a series falls on between two days, both included."""
    if until < start:
        return []
    if r.count is not None:
        until = min(until, last_day(r, start))
    days = _fitting(replace(r, count=None), start, since, until)
    return [start, *days] if start >= since and days[:1] != [start] else days


def first_day(r: Rule, start: int) -> int:
    """The first day on or after `start` that fits the rule."""
    return next(iter(_fitting(replace(r, count=1), start, start, start + 36_600)), start)


def move_rule(r: Rule, before: int, after: int) -> Rule:
    """Keeps a rule in step when one of its days moves: every Wednesday becomes every Thursday."""
    (year, month, date), (new_year, new_month, new_date) = ymd(before), ymd(after)
    left = month_length(new_year, new_month) - new_date

    def swap(numbers: Iterable[int], old: int, new: int) -> tuple[int, ...]:
        return tuple(sorted({new if n == old else n for n in numbers}))
    by_day, by_month_day = r.by_day, r.by_month_day
    if r.freq == 'WEEKLY':
        by_day = tuple(ByDay(0, day) for day in swap([d.day for d in by_day], weekday(before), weekday(after)))
    elif len(by_day) == 1 and by_day[0].nth and by_day[0].day == weekday(before):
        by_day = (ByDay(-1 if (by_day[0].nth < 0 and left < 7) or new_date > 28 else (new_date + 6) // 7, weekday(after)),)
    if date in by_month_day:
        by_month_day = swap(by_month_day, date, new_date)
    elif len(by_month_day) == 1 and date == month_length(year, month) + 1 + by_month_day[0] and left:
        by_month_day = (new_date,)
    return replace(r, by_day=by_day, by_month_day=by_month_day, by_month=swap(r.by_month, month, new_month) if r.freq == 'YEARLY' else r.by_month)


# Tasks: ticking one off brings the next one

def pin_rule(text: str, due: str) -> str:
    """"Every week" from a Friday becomes "every Friday", so that putting one off does not move the ones after it."""
    r, day = parse_rule(text), day_of(due)
    if not r or r.by_day or r.by_month_day or r.by_year_day or r.by_week_no:
        return text
    _, month, date = ymd(day)
    if r.freq == 'WEEKLY':
        r = replace(r, by_day=(ByDay(0, weekday(day)),))
    if r.freq in ('MONTHLY', 'YEARLY'):
        r = replace(r, by_month_day=(date,))
    if r.freq == 'YEARLY' and not r.by_month:
        r = replace(r, by_month=(month,))
    return format_rule(r)


def next_due(text: str, due: str, today: str) -> tuple[str, str] | None:
    """The day and the rule of the next one, always after today. None when this was the last."""
    r = parse_rule(text)
    if not r:
        return None
    start = day_of(due)
    after = max(start, day_of(today)) + 1
    endless = replace(r, count=None)
    # Far enough for 29 February, and for rules that rarely fit.
    found = next((days[0] for n in (40, 800, 366 * 30) if (days := rule_days(endless, start, after, after + n))), None)
    if found is None or (r.until and date_of(found).replace('-', '') > r.until[:8]):
        return None
    left = r.count and r.count - len(rule_days(endless, start, start, found - 1))
    return None if left is not None and left < 1 else (date_of(found), format_rule(replace(r, count=left)))
