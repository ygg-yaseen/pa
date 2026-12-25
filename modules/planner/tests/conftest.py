import pytest

P = '/apps/planner'
KOL = 'Asia/Kolkata'


class Planner:
    """PA with the Planner turned on, and short ways to say what the tests need."""

    def __init__(self, pa):
        self.pa = pa
        self.ok = lambda method, path, body=None: pa.ok(method, P + path, body)
        self.call = lambda method, path, body=None: pa.call(method, P + path, body)
        self.calendar = self.ok('GET', '/meta')['calendars'][0]['id']

    def add(self, title, when, **more):
        return self.ok('POST', '/events', {'calendar_id': self.calendar, 'title': title, 'when': when} | more)

    def list(self, first, last, zone=KOL):
        return self.ok('GET', f'/events?from={first}&to={last}&zone={zone}')

    def task(self, title, **more):
        return self.ok('POST', '/tasks', {'title': title} | more)

    def clear(self):
        self.pa.rows('delete from pl_event')
        self.pa.rows('delete from pl_task')


def timed(start, end, zone=KOL):
    return {'all_day': False, 'start': start, 'end': end, 'time_zone': zone}


def whole(start, end=None):
    return {'all_day': True, 'start': start, 'end': end or start, 'time_zone': KOL}


@pytest.fixture(scope='module')
def planner(pa):
    pa.ok('POST', '/apps/planner/enable')
    return Planner(pa)


@pytest.fixture
def clean(planner):
    planner.clear()
    return planner
