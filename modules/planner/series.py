"""When an event happens, once or again and again."""

import math
import re
from collections.abc import Callable
from dataclasses import dataclass, replace

from .days import date_of, day_of
from .repeat import Rule, first_day, format_rule, last_day, move_rule, parse_rule, rule_days, until_date
from .zone import DAY, SECOND, instant, is_zone, moment, plain, wall


@dataclass(frozen=True)
class When:
    """All-day events run from midnight to midnight in UTC, whatever the reader's time zone."""
    all_day: bool
    start: int
    end: int
    zone: str

    @property
    def clock_zone(self) -> str:
        return 'UTC' if self.all_day else self.zone

    @property
    def day(self) -> int:
        return wall(self.start, self.clock_zone) // DAY

    @property
    def clock(self) -> int:
        """The time of day at which it starts."""
        return wall(self.start, self.clock_zone) % DAY

    @property
    def length(self) -> int:
        return self.end - self.start

    def at(self, day: int, clock: int) -> int:
        return instant(day * DAY + clock, self.clock_zone)


@dataclass(frozen=True)
class Series(When):
    rule: str | None = None
    dates: tuple[str, ...] = ()  # single dates added or left out: RDATE and EXDATE lines, and any second rule

    @property
    def repeats(self) -> bool:
        return self.rule is not None or bool(self.dates)


def once(w: When) -> Series:
    return Series(w.all_day, w.start, w.end, w.zone)


def key_of(all_day: bool, start: int) -> str:
    """An occurrence is known by its planned start, even after it has been moved."""
    return date_of(start // DAY) if all_day else plain(start)


def start_of(key: str) -> int:
    return day_of(key) * DAY if len(key) == 10 else moment(key)


def _compact(at: int) -> str:
    return re.sub('[-:]', '', plain(at))


def _read_stamp(text: str, zone: str) -> int | None:
    """20261225, 20261225T093000 or 20261225T040000Z."""
    m = re.fullmatch(r'([0-9]{4})([0-9]{2})([0-9]{2})(?:T([0-9]{2})([0-9]{2})([0-9]{2})(Z?))?', text)
    try:
        at = m and moment(f'{m[1]}-{m[2]}-{m[3]}T{m[4] or "00"}:{m[5] or "00"}:{m[6] or "00"}Z')
    except ValueError:
        return None
    return at if not m or m[7] else instant(at, zone)


# The last day of a rule

#: Some calendars write "until 31 December 9999" for ever. One day later there would be no such date.
_LATEST = day_of('9999-12-30')


def _until_day(rule: Rule, w: When) -> float:
    if not rule.until:
        return math.inf
    if w.all_day or len(rule.until) == 8:
        return min(day_of(until_date(rule.until)), _LATEST)
    day, clock = divmod(wall(_read_stamp(rule.until, w.zone), w.zone), DAY)
    return min(day if clock >= w.clock else day - 1, _LATEST)


def _with_until(rule: Rule, w: When, day: int) -> str:
    """Google Calendar wants the exact last moment for timed events, and a plain date for all-day ones."""
    day = min(day, _LATEST)
    until = date_of(day).replace('-', '') if w.all_day else _compact(instant((day + 1) * DAY - SECOND, w.zone))
    return format_rule(replace(rule, count=None, until=until))


def for_reading(w: When, text: str | None) -> str | None:
    """For people, a rule ends on a day."""
    rule = text and parse_rule(text)
    return format_rule(replace(rule, until=date_of(_until_day(rule, w)).replace('-', ''))) if rule and rule.until else text


def for_storing(w: When, text: str | None) -> str | None:
    rule = text and parse_rule(text)
    return _with_until(rule, w, _until_day(rule, w)) if rule and rule.until else text


# Lines with single dates

@dataclass(frozen=True)
class _Line:
    kind: str
    at: list[int]
    days: list[int]
    text: str


def _read_line(line: str, w: When) -> _Line:
    head, _, body = line.partition(':')
    kind, *params = head.upper().split(';')
    if kind in ('RRULE', 'EXRULE'):
        return _Line(kind, [], [], body)
    named = re.search(r'TZID=([^;:]+)', head, re.I)
    zone = named[1] if named and is_zone(named[1]) else w.zone
    values = [v for part in body.split(',') if _read_stamp(v := part.split('/')[0].strip(), 'UTC') is not None]
    if not w.all_day and ('VALUE=DATE' in params or (values and all(len(v) == 8 for v in values))):
        return _Line(kind, [], [_read_stamp(v, 'UTC') // DAY for v in values], body)
    return _Line(kind, [_read_stamp(v[:8], 'UTC') if w.all_day else _read_stamp(v, zone) for v in values], [], body)


def _write_dates(kind: str, w: When, starts: list[int]) -> str:
    return f'{kind};VALUE=DATE:' + ','.join(_compact(at)[:8] for at in starts) if w.all_day else f'{kind}:' + ','.join(map(_compact, starts))


# Which moments a series falls on

#: How far back to look for one that is still going on. Nothing that repeats takes this long.
LONGEST = 1000 * DAY


def occurrences(s: Series, since: int, until: int) -> list[int]:
    """The planned starts of a series that touch the time between two moments."""
    if since > until:
        return []
    first, clock = s.day, s.clock
    low, high = (since - min(s.length, LONGEST)) // DAY - 1, until // DAY + 1
    lines = [_read_line(line, s) for line in s.dates]

    def run(text: str) -> list[int]:
        rule = parse_rule(text)
        if not rule:
            return [s.start]  # not a rule PA can follow: show the first one only
        return [s.start if d == first else s.at(d, clock) for d in rule_days(rule, first, low, min(high, _until_day(rule, s)))]
    found = {s.start} if s.rule is None else set(run(s.rule))
    for line in lines:
        if line.kind == 'RRULE':
            found.update(run(line.text))
        elif line.kind == 'RDATE':
            found.update(line.at, (s.at(d, clock) for d in line.days))
    days_out = set()
    for line in lines:
        if line.kind == 'EXDATE':
            found.difference_update(line.at)
            days_out.update(line.days)
        elif line.kind == 'EXRULE':
            found.difference_update(run(line.text))
    return sorted(at for at in found if at < until and (at >= since or at + s.length > since) and (not days_out or wall(at, s.clock_zone) // DAY not in days_out))


def comes_at(s: Series, start: int) -> bool:
    return start in occurrences(s, start, start + 1)


def last_end(s: Series) -> int | None:
    """A time after which the series is certainly over, or None if it goes on for ever."""
    first, last = s.day, s.end
    lines = [_read_line(line, s) for line in s.dates]
    for text in [*([] if s.rule is None else [s.rule]), *(line.text for line in lines if line.kind == 'RRULE')]:
        rule = parse_rule(text)
        if not rule:
            continue
        if not rule.count and not rule.until:
            return None
        last = max(last, ((last_day(rule, first) if rule.count else _until_day(rule, s)) + 2) * DAY + s.length)
    for line in lines:
        if line.kind == 'RDATE':
            last = max([last, *(at + s.length for at in line.at), *((d + 2) * DAY + s.length for d in line.days)])
    return last


def align(s: Series) -> Series:
    """Starts the series on a day its rule falls on."""
    rule = s.rule and parse_rule(s.rule)
    day = first_day(replace(rule, until=None), s.day) if rule else s.day
    if day == s.day:
        return s
    start = s.at(day, s.clock)
    return replace(s, start=start, end=start + s.length)


def move_series(s: Series, seen: When, next_: When) -> tuple[Series, Callable[[int], int]]:
    """The whole series after somebody changed one occurrence from `seen` to `next_`: other days and times follow.
    Also says where each old occurrence went."""
    before = seen.day
    days = next_.day - before
    # The occurrence may differ from its series, being all day for example. Only what was changed about it now counts for the others.
    same_clock = next_.clock == seen.clock and next_.all_day == seen.all_day and next_.zone == seen.zone
    all_day, zone = (s.all_day, s.zone) if same_clock else (next_.all_day, next_.zone)
    same_length = (next_.length == seen.length and next_.all_day == seen.all_day) or all_day != next_.all_day
    rule = s.rule and parse_rule(s.rule)
    moved = move_rule(rule, before, next_.day) if rule and days else rule
    # Moving Wednesday in "Monday, Wednesday, Friday" leaves a series that began on a Monday where it began.
    several = bool(rule) and rule.freq == 'WEEKLY' and len(rule.by_day) > 1 and (s.day - before) % 7 != 0
    shape = When(all_day, 0, 0, zone)
    clock = s.clock if same_clock else next_.clock
    length = s.length if same_length and all_day == s.all_day else next_.length
    start = shape.at(s.day + (0 if several else days), clock)
    when = When(all_day, start, start + length, zone)

    def follow(at: int) -> int:
        day = wall(at, s.clock_zone) // DAY
        return shape.at(day if several and (day - before) % 7 != 0 else day + days, clock)
    dates = []
    for text in s.dates:
        line = _read_line(text, s)
        if line.kind.endswith('RULE'):
            dates.append(text)
        elif at := [follow(a) for a in [*line.at, *(s.at(d, s.clock) for d in line.days)]]:
            dates.append(_write_dates(line.kind, when, at))
    text = s.rule
    if moved:
        text = _with_until(moved, when, _until_day(rule, s) + (0 if several else days)) if moved.until else format_rule(moved)
    return align(Series(all_day, start, start + length, zone, text, tuple(dates))), follow


def split_series(s: Series, at: int) -> tuple[Series, Series]:
    """Ends the series just before the occurrence that starts at `at`, and gives what is left as a new one."""
    day = wall(at, s.clock_zone) // DAY
    rule = s.rule and parse_rule(s.rule)

    def part(keep: Callable[[int], bool]) -> tuple[str, ...]:
        dates = []
        for text in s.dates:
            line = _read_line(text, s)
            if line.kind.endswith('RULE'):
                dates.append(text)
            elif left := [a for a in [*line.at, *(s.at(d, s.clock) for d in line.days)] if keep(a)]:
                dates.append(_write_dates(line.kind, s, left))
        return tuple(dates)
    used = len(rule_days(rule, s.day, s.day, day - 1)) if rule and rule.count else 0
    before = replace(s, rule=_with_until(rule, s, day - 1) if rule else s.rule, dates=part(lambda a: a < at))
    after = replace(s, start=at, end=at + s.length, dates=part(lambda a: a >= at),
                    rule=format_rule(replace(rule, count=max(1, rule.count - used))) if rule and rule.count else s.rule)
    return before, after
