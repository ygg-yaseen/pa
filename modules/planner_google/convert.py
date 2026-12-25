"""An event as PA keeps it, and as Google writes it. Nothing here talks to anybody."""

import re
from html.parser import HTMLParser
from typing import Literal, NotRequired, TypedDict

from modules.planner.days import date_of, day_of
from modules.planner.events import Event, timing
from modules.planner.series import Series, start_of
from modules.planner.zone import DAY, is_zone, moment, plain


class Time(TypedDict):
    """Dates for all-day events, the day after the last one included; moments for the others. An all-day event has no zone."""
    allDay: bool
    start: str
    end: str
    zone: str | None
    rule: str | None
    dates: list[str]


class Shared(TypedDict):
    """What PA and Google both know about an event."""
    title: str
    notes: str | None
    location: str | None
    color: int | None
    busy: bool
    reminders: list[int] | None
    cancelled: bool
    time: Time
    # In google_base, for an occurrence: its planned start there, and whether PA has to look again before it relies on this
    origin: NotRequired[str]
    unsure: NotRequired[bool]


type Field = Literal['title', 'notes', 'location', 'color', 'busy', 'reminders', 'time']
FIELDS: tuple[Field, ...] = ('title', 'notes', 'location', 'color', 'busy', 'reminders', 'time')


def time_of(all_day: bool, start: int, end: int, zone: str, rule: str | None = None, dates=()) -> Time:
    if all_day:
        return {'allDay': True, 'start': date_of(start // DAY), 'end': date_of(end // DAY), 'zone': None, 'rule': rule, 'dates': [*dates]}
    return {'allDay': False, 'start': plain(start), 'end': plain(end), 'zone': zone, 'rule': rule, 'dates': [*dates]}


def shared_of(r: Event) -> Shared:
    return {**r.content, 'cancelled': r.cancelled, 'time': time_of(r.all_day, r.starts, r.ends, r.time_zone, r.rule, r.dates)}


def planned_at(series: Shared, origin: str) -> Shared:
    """An occurrence that nobody has changed."""
    t, at = series['time'], start_of(origin)
    return without_marks(series) | {'cancelled': False, 'time': time_of(t['allDay'], at, at + start_of(t['end']) - start_of(t['start']), t['zone'] or 'UTC')}


def without_marks(e: Shared) -> Shared:
    return {name: v for name, v in e.items() if name not in ('origin', 'unsure')}


# From Google

_FORMATTED = re.compile(r'</?(?:a|b|i|u|p|s|br|hr|ul|ol|li|div|span|strong|em|h\d|table|tr|td|html-blob|pre|font|wbr)\b[^<>]*>', re.I)


class _Words(HTMLParser):
    """Google's notes may be formatted. PA shows their words."""
    BEFORE = {'br': '\n', 'hr': '\n', 'li': '\n• '}
    AFTER = dict.fromkeys(('p', 'div', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'pre'), '\n') | {'td': ' '}

    def __init__(self, text: str):
        super().__init__()
        self.said: list[str] = []
        self._link: tuple[str, int] | None = None  # where it leads, and where its name begins
        self.feed(text)
        self.close()

    def handle_data(self, data):
        self.said.append(data.replace('\r', '').replace('\n', ' ').replace('\xa0', ' '))

    def handle_starttag(self, tag, attrs):
        self.said.append(self.BEFORE.get(tag, ''))
        if tag == 'a' and (to := dict(attrs).get('href')):
            self._link = to, len(self.said)

    def handle_endtag(self, tag):
        self.said.append(self.AFTER.get(tag, ''))
        if tag == 'a' and self._link:
            (to, at), self._link = self._link, None
            name = ''.join(self.said[at:]).strip()
            if name not in (to, re.sub('^(mailto:|https?://)', '', to).removesuffix('/')):
                self.said[at:] = [f'{name} ({to})' if name else to]


def words_of(text: str) -> str:
    if not _FORMATTED.search(text):
        return text
    lines = (' '.join(line.split()) for line in ''.join(_Words(text).said).split('\n'))
    return re.sub('\n{3,}', '\n\n', '\n'.join(lines)).strip()


def _popups(reminders: list[dict] | None) -> list[int]:
    return sorted({r['minutes'] for r in reminders or [] if r.get('method') == 'popup'})


#: Dates before and after these are not for a calendar on a wall, and further on there are none that Python knows.
_FIRST, _LAST = day_of('1000-01-01') * DAY, day_of('9000-01-01') * DAY


def time_in(t: dict | None) -> int | None:
    """A time as Google writes it, if it is one PA can show."""
    try:
        at = day_of(t['date']) * DAY if t.get('date') else moment(t['dateTime'])
    except (AttributeError, KeyError, TypeError, ValueError):
        return None
    return at if _FIRST <= at < _LAST else None


def origin_of(t: dict) -> str:
    return t['date'] if t.get('date') else plain(moment(t['dateTime']))


def time_from(g: dict, zone: str) -> Time:
    lines = g.get('recurrence') or []
    first = next((n for n, line in enumerate(lines) if line[:6].upper() == 'RRULE:'), None)
    s = g['start']
    all_day, start = bool(s.get('date')), time_in(s)
    end = max(time_in(g.get('end')) or start, start + (DAY if all_day else 0))
    return time_of(all_day, start, end, s['timeZone'] if is_zone(s.get('timeZone') or '') else zone,
                   None if first is None else lines[first][6:], [line for n, line in enumerate(lines) if n != first])


def from_google(g: dict, zone: str) -> Shared:
    color, notes, reminders = g.get('colorId') or '', g.get('description'), g.get('reminders')
    return {
        'title': g.get('summary') or '', 'notes': (notes and words_of(notes)) or None, 'location': g.get('location') or None,
        'color': int(color) if re.fullmatch('[1-9]|1[01]', color) else None, 'busy': g.get('transparency') != 'transparent',
        'reminders': _popups(reminders.get('overrides')) if reminders and not reminders.get('useDefault') else None,
        'cancelled': g.get('status') == 'cancelled', 'time': time_from(g, zone),
    }


def occurrence_of(g: dict, zone: str, planned: Shared) -> Shared:
    """One occurrence of a series. A deleted one comes without its contents."""
    if g.get('status') == 'cancelled':
        return planned | {'cancelled': True}
    e = from_google(g, zone)
    return e | {'time': e['time'] | {'rule': None, 'dates': []}}


def _web(address: str | None) -> str | None:
    """Others write these, so nothing but a web address is let in."""
    return address if address and re.match('https?://', address) else None


def info_of(g: dict) -> dict:
    """What only Google knows. `locked`: PA may not change it."""
    guests = [a for a in g.get('attendees') or [] if a.get('email') and not a.get('resource')]
    organizer, meeting = g.get('organizer') or {}, (g.get('conferenceData') or {}).get('entryPoints') or []
    info = {
        'uid': g.get('iCalUID'), 'link': _web(g.get('htmlLink')),
        'answer': next((a.get('responseStatus') for a in guests if a.get('self')), None),
        'call': _web(next((p.get('uri') for p in meeting if p.get('entryPointType') == 'video'), None)) or _web(g.get('hangoutLink')),
        # Somebody else's event, or one that Google makes itself, such as a birthday
        'locked': bool(g.get('locked') or (g.get('eventType') or 'default') != 'default'
                       or (organizer and not organizer.get('self') and not g.get('guestsCanModify'))) or None,
        'guests': [{'name': a.get('displayName') or a['email'], 'email': a['email'], 'answer': a.get('responseStatus') or 'needsAction'}
                   | ({'me': True} if a.get('self') else {}) | ({'host': True} if a.get('organizer') else {}) for a in guests[:100]] or None,
        'emails': [r['minutes'] for r in (g.get('reminders') or {}).get('overrides') or [] if r.get('method') == 'email'] or None,
    }
    return {name: v for name, v in info.items() if v is not None}


def calendar_from(g: dict) -> dict:
    color = g.get('backgroundColor') or ''
    return {'name': (g.get('summaryOverride') or g.get('summary') or g['id'])[:100],
            'color': color.lower() if re.fullmatch('#[0-9a-fA-F]{6}', color) else '#257de0', 'reminders': _popups(g.get('defaultReminders'))[:5]}


# To Google

def differs(a: Shared, b: Shared) -> list[Field]:
    return [name for name in FIELDS if a[name] != b[name]]


def same(a: Shared, b: Shared) -> bool:
    return a['cancelled'] == b['cancelled'] and (a['cancelled'] or not differs(a, b))


def to_google(e: Shared, fields: list[Field], change: bool = True, once: bool = False, emails: list[int] | None = None) -> dict:
    """The parts of an event Google should have. In a change, None takes something away."""
    t = e['time']

    def at(value: str) -> dict:
        return {'date': value, 'dateTime': None, 'timeZone': None} if t['allDay'] else {'dateTime': value, 'timeZone': t['zone'], 'date': None}

    def reminders() -> dict:
        if e['reminders'] is None:
            return {'useDefault': True, 'overrides': None}
        every = [{'method': 'popup', 'minutes': m} for m in e['reminders']] + [{'method': 'email', 'minutes': m} for m in emails or []]
        return {'useDefault': False, 'overrides': every[:5]}

    def time() -> dict:
        lines = [*([f'RRULE:{t["rule"]}'] if t['rule'] else []), *t['dates']]
        return {'start': at(t['start']), 'end': at(t['end'])} | ({} if once else {'recurrence': lines or None})
    parts = {
        'title': lambda: {'summary': e['title']}, 'notes': lambda: {'description': e['notes']}, 'location': lambda: {'location': e['location']},
        'color': lambda: {'colorId': None if e['color'] is None else str(e['color'])},
        'busy': lambda: {'transparency': 'opaque' if e['busy'] else 'transparent'}, 'reminders': lambda: {'reminders': reminders()}, 'time': time,
    }
    body = {}
    for name in fields:
        body |= parts[name]()
    return body if change else _without_none(body)


def _without_none(o: dict) -> dict:
    return {name: _without_none(v) if isinstance(v, dict) else v for name, v in o.items() if v is not None}


# Both have changed it

def merge(here: Shared, base: Shared, there: Shared, here_is_later: bool) -> Shared:
    """Takes each part from the side that changed it since `base`. When both did, the later one counts."""
    theirs, next_ = differs(there, base), dict(there)
    for name in differs(here, base):
        if name not in theirs or here_is_later:
            next_[name] = here[name]
    if here['cancelled'] != base['cancelled'] and (there['cancelled'] == base['cancelled'] or here_is_later):
        next_['cancelled'] = here['cancelled']
    return next_


def columns_of(e: Shared, zone: str) -> dict:
    """The columns of pl_event for what both sides know. `zone`: for an all-day event, which has none in Google."""
    t = e['time']
    series = Series(t['allDay'], start_of(t['start']), start_of(t['end']), t['zone'] or zone, t['rule'], tuple(t['dates']))
    return {name: e[name] for name in ('title', 'notes', 'location', 'color', 'busy', 'reminders', 'cancelled')} | timing(series)
