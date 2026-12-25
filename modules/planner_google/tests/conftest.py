from collections import Counter
from urllib.parse import urlencode

import httpx
import pytest

from base.config import config
from modules.planner.days import day_of
from modules.planner.series import start_of
from modules.planner.zone import DAY

from .google import KEY_FILE, ZONE, Pretend, line_of

ME = 'someone@example.com'
SPAN = day_of('2026-11-01') * DAY, day_of('2027-04-01') * DAY


def timed(start, end):
    return {'all_day': False, 'start': start, 'end': end, 'time_zone': ZONE}


def whole(start, end):
    return {'all_day': True, 'start': start, 'end': end, 'time_zone': ZONE}


class Side:
    """PA with a planner, and somebody using the stand-in for Google."""

    def __init__(self, pa, google: Pretend):
        self.pa, self.google = pa, google
        google.calendar(ME, summary='Me')
        pa.ok('POST', '/apps/planner/enable')

    def ok(self, method, path, body=None):
        return self.pa.ok(method, f'/apps/planner{path}', body)

    def call(self, method, path, body=None):
        return self.pa.call(method, f'/apps/planner{path}', body)

    def its(self, method, path, body=None):
        """An address of the connection with Google."""
        return self.pa.ok(method, f'/apps/planner-google{path}', body)

    def its_call(self, method, path, body=None):
        return self.pa.call(method, f'/apps/planner-google{path}', body)

    def sign_in(self, email=None) -> str:
        """What the page says where Google brings somebody back to."""
        return httpx.get(self.google.consent(self.its('POST', '/sign-in')['url'], email)).text

    def connect(self):
        self.its('PUT', '/client', KEY_FILE)
        self.sign_in()
        self.sync()

    def sync(self) -> dict:
        return self.its('POST', '/sync')

    def settle(self) -> dict:
        """Deleting waits for the time in which it can be undone. Here that time is over at once."""
        for _ in range(2):
            self.pa.rows("""update pl_event set deleted_at=deleted_at - interval '1 minute', changed_at=changed_at - interval '1 minute'
                where version is distinct from sent""")
            status = self.sync()
        return status

    def id_of(self, calendar) -> int:
        return self.pa.rows('select id from pl_calendar where google_id=$1', calendar)[0]['id']

    def add(self, title, when, calendar=ME, **more) -> int:
        return self.ok('POST', '/events', {'calendar_id': self.id_of(calendar), 'title': title, 'when': when} | more)['id']

    def events(self, first='2026-12-01', last='2027-01-31') -> list[dict]:
        return self.ok('GET', '/events?' + urlencode({'from': first, 'to': last, 'zone': ZONE}))

    def named(self, title) -> list[dict]:
        return [e for e in self.events() if e['title'] == title]

    def in_google(self, title, calendar=ME) -> list[dict]:
        with self.google:
            return [e for e in self.google.events[calendar].values() if e.get('summary') == title and e['status'] != 'cancelled']

    def here(self, calendar=ME) -> list[str]:
        """What a calendar shows in PA, written like the stand-in writes it for Google."""
        lines, id = [], self.id_of(calendar)
        for e in self.events('2026-10-20', '2027-04-10'):
            start, end = start_of(e['start']), start_of(e['end']) + (DAY if e['all_day'] else 0)
            if e['calendar_id'] == id and start < SPAN[1] and (end > SPAN[0] or start >= SPAN[0]):
                lines.append(line_of(start, end, e['all_day'], e))
        return sorted(lines)

    def there(self, calendar=ME) -> list[str]:
        return self.google.shown(calendar, *SPAN)

    def agree(self, calendar=ME, note=''):
        """Both sides have to show the same."""
        same_lines(self.here(calendar), self.there(calendar), f'PA and Google {note}')


def same_lines(a: list[str], b: list[str], note=''):
    """Tells only the differences."""
    a, b = Counter(a), Counter(b)
    only_in_first, only_in_second = list((a - b).elements())[:6], list((b - a).elements())[:6]
    assert (only_in_first, only_in_second) == ([], []), note


@pytest.fixture(scope='module')
def side(pa):
    google = Pretend()
    config.google_url = google.url
    yield Side(pa, google)
    config.google_url = None
    google.close()
