"""What there is to be reminded of. The Mac asks for this list, and then says each at its time, even when PA is closed."""

import asyncio
import time
from collections import defaultdict
from urllib.parse import urlencode

from base.db import Database

from .clock import clock_text, day_text, range_text
from .days import date_of, day_of
from .events import between
from .habits import read_habits, week_of
from .offers import entries
from .settings import read_settings
from .tasks import read_tasks
from .zone import DAY, MINUTE, instant, iso, moment, wall

#: So many days ahead, and so many reminders at most. macOS keeps 64 for an app.
AHEAD, MOST = 30, 60
#: The earliest a reminder can come before something, in days.
LEAD = 28
#: Habits come every day, so only the next days are taken: the rest of the list is for everything else.
HABIT_DAYS = 7


def _minutes(clock: str) -> int:
    return int(clock[:2]) * 60 + int(clock[3:5])


def _short(text: str, most: int = 200) -> str:
    return f'{text[:most - 1].rstrip()}…' if len(text) > most else text


async def reminders(db: Database, zone: str, now: int | None = None) -> list[dict]:
    """From now on, soonest first, for somebody in `zone`. `at`: when to say it. `path`: the page of PA that shows it.
    `call`: where to join it."""
    now = time.time_ns() // 1_000_000 if now is None else now

    def day_at(at: int) -> int:
        return wall(at, zone) // DAY

    def on(day: int, minutes: int) -> int:
        return instant(day * DAY + minutes * MINUTE, zone)

    def named(day: int, at: int) -> str:
        """A day as somebody says it who is reminded at that moment. Nothing when it is the same day."""
        ahead = day - day_at(at)
        return '' if ahead == 0 else 'Tomorrow' if ahead == 1 else day_text(day)

    today = day_at(now)
    last = date_of(today + AHEAD + LEAD)
    settings, calendars, events, tasks, habits, owed = await asyncio.gather(
        read_settings(db), db.rows('select id, reminders from pl_calendar'), between(db, date_of(today), last, zone),
        read_tasks(db, open=True), read_habits(db), entries(db, None, last))
    clock = settings['clock']
    morning = settings['task_reminder']
    usual = {c['id']: c['reminders'] for c in calendars}
    found: list[tuple[int, dict]] = []

    def add(at: int, key: str, title: str, text: str, path: str, **more):
        found.append((at, {'key': key, 'at': iso(at), 'title': title, 'text': text, 'path': path} | more))

    for e in events:
        if (e['google'] or {}).get('answer') == 'declined':
            continue
        whole = e['all_day']
        start, end = (None, None) if whole else (moment(e['start']), moment(e['end']))
        first, until = (day_of(e['start']), day_of(e['end'])) if whole else (day_at(start), day_at(end - 1))
        path = '/planner/calendar?' + urlencode({'date': date_of(first), 'event': e['event']} | ({'origin': e['origin']} if e['origin'] else {}))
        place = _short(' '.join(e['location'].split()), 80) if e['location'] and '://' not in e['location'] else ''
        for before in dict.fromkeys(e['reminders'] if e['reminders'] is not None else [] if whole else usual.get(e['calendar_id'], [])):
            at = instant(first * DAY - before * MINUTE, zone) if whole else start - before * MINUTE
            day = named(first, at)
            if whole:
                text = (day or 'Today') + (f' until {day_text(until)}' if until > first else '')
            else:
                begins, ends = (wall(t, zone) % DAY // MINUTE for t in (start, end))
                text = (f'{day}, ' if day else '') + (f'from {clock_text(begins, clock)}' if until > first else range_text(begins, ends or 1440, clock))
            add(at, f'event {e["event"]} {e["origin"] or ""} {before}', _short(e['title'] or '(No title)'),
                ' · '.join(filter(None, [text[0].upper() + text[1:], place])), path, **{'call': e['call']} if 'call' in e else {})

    due = [t for t in tasks if t['due'] is not None and t['parent_id'] is None]
    for t in due:
        if not t['due_time']:
            continue
        day, minutes = day_of(t['due']), _minutes(t['due_time'])
        for before in dict.fromkeys([0] if t['reminders'] is None else t['reminders']):
            at = on(day, minutes) - before * MINUTE
            when = named(day, at)
            add(at, f'task {t["id"]} {before}', _short(t['title']),
                f'Due {f"{when.replace("Tomorrow", "tomorrow")} at" if when else "at"} {clock_text(minutes, clock)}', f'/planner/tasks?task={t["id"]}')

    # Tasks that only have a day are named together, in the morning.
    if morning:
        by_day = defaultdict(list)
        for t in due:
            if not t['due_time']:
                by_day[t['due']].append(t)
        for date, some in by_day.items():
            one = some[0] if len(some) == 1 else None
            add(on(day_of(date), _minutes(morning)), f'day {date}', _short(one['title']) if one else f'{len(some)} tasks for today',
                'For today' if one else _short(', '.join(t['title'] for t in some)), f'/planner/tasks?task={one["id"]}' if one else '/planner/today')

    # Payments and the like are named some days ahead, and once more on the day itself.
    if settings['app_reminder'] is not None:
        for entry in owed:
            day = day_of(entry['day'])
            for before in dict.fromkeys([settings['app_reminder'], 0]):
                when = {0: 'today', 1: 'tomorrow'}.get(before) or day_text(day)
                add(on(day - before, _minutes(morning or '09:00')), f'{entry["app"]} {entry["key"]} {before}', _short(entry['title']),
                    ' · '.join(filter(None, [entry['value'], f'due {when}'])), entry['path'])

    for day in range(today, today + HABIT_DAYS):
        by_time = defaultdict(list)
        for h in habits:
            if h.remind_at and h.due_on(day) and day not in h.ticks and (h.times is None or h.done_in_week(week_of(day, settings['week_start'])) < h.times):
                by_time[h.remind_at].append(h.name)
        for at_time, some in by_time.items():
            one = len(some) == 1
            add(on(day, _minutes(at_time)), f'habits {date_of(day)} {at_time}', some[0] if one else f'{len(some)} habits for today',
                'Habit for today' if one else _short(', '.join(some)), '/planner/today')
    soon = [r for r in found if now < r[0] < now + AHEAD * DAY]
    return [r for _, r in sorted(soon, key=lambda r: r[0])[:MOST]]
