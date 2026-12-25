"""What an attacker would try. The addresses are taken from PA itself, so those of a new module are tested as well."""

import random
import re
import socket
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

import pytest
from fastapi.openapi.utils import get_openapi

from base import app, crypto
from base.modules import modules

from .harness import Pa, words

NOBODY = f'pa_session={"a" * 64}'
API = get_openapi(title='PA', version='', routes=app.create_app().app.routes)
#: (method, path, what it accepts)
ADDRESSES = [(method.upper(), path, about) for path, methods in API['paths'].items() for method, about in methods.items() if path != '/']

#: All that works before somebody has signed in. Each of them asks for a password itself, or tells nothing about anybody.
FRONT_DOOR = {('GET', '/api/status'), ('POST', '/api/setup'), ('POST', '/api/login'),
              ('POST', '/api/databases'), ('POST', '/api/databases/list'), ('POST', '/api/databases/delete')}

PLACES = {'{id}': '1', '{day}': '2026-12-25'}


@pytest.fixture(scope='module')
def pa(tmp_path_factory):
    """PA with alice signed in, with screens of its own, and with something secret beside them."""
    folder = tmp_path_factory.mktemp('built')
    (folder / 'dist/assets').mkdir(parents=True)
    (folder / 'dist-other').mkdir()
    for name, text in {'dist/index.html': 'the page', 'dist/assets/a.js': 'a script', 'secret.txt': 'SECRET', 'dist-other/secret.txt': 'SECRET'}.items():
        (folder / name).write_text(text)
    (folder / 'dist/link.txt').symlink_to(folder / 'secret.txt')
    was, app.PAGES = app.PAGES, folder / 'dist'
    with Pa() as pa:
        pa.sign_up()
        yield pa
    app.PAGES = was


def turn(pa: Pa, how: str):
    for id in ('credit-card', 'planner'):
        pa.ok('POST', f'/apps/{id}/{how}', {})


def filled(path: str) -> str:
    for name, value in PLACES.items():
        path = path.replace(name, value)
    return path.removeprefix('/api')


# Without permission

@pytest.mark.parametrize('cookie', ['', NOBODY, 'pa_session=', "pa_session=' or 1=1 --"])
def test_everything_behind_the_front_door_needs_signing_in(pa, cookie):
    open_ = {(method, path) for method, path, _ in ADDRESSES if pa.call(method, filled(path), {} if method != 'GET' else None, cookie=cookie or 'x=y').status != 401}
    assert open_ == FRONT_DOOR


def test_everything_of_an_app_needs_it_to_be_on(pa):
    turn(pa, 'disable')
    of_modules = [(method, path) for method, path, _ in ADDRESSES if re.match(r'/api/apps/[\w-]+/', path)]
    assert {path.split('/')[3] for _, path in of_modules} == {m.id for m in modules if m.router}
    for method, path in of_modules:
        r = pa.call(method, filled(path), {} if method != 'GET' else None)
        assert r.status == 403 and words(r).endswith('in the App Store first'), (method, path, r.status, r.data)


def test_guesses_side_by_side_count_too(pa):
    def guess(n: int) -> int:
        return pa.call('POST', '/login', {'database': 'bob', 'login': 'bob', 'password': f'guess {n}'}, cookie='x=y').status
    with ThreadPoolExecutor(12) as many:
        assert sorted(many.map(guess, range(12))) == [401] * 5 + [429] * 7


def test_a_name_that_does_not_exist_takes_as_long(pa, monkeypatch):
    work, slow = [], crypto._key_of

    async def counted(*given):
        work.append(given)
        return await slow(*given)
    monkeypatch.setattr(crypto, '_key_of', counted)
    said = []
    for name in ('alice', 'nobody'):
        r = pa.call('POST', '/login', {'database': name, 'login': 'alice', 'password': 'wrong'}, cookie='x=y')
        said.append((r.status, r.data, len(work)))
        work.clear()
    assert said[0] == said[1] and said[0][2] == 1


# Below HTTP

def raw(pa: Pa, request: str) -> tuple[int, str, str]:
    """Sends exactly this, and asks to end the connection afterwards. The status, the headers and the text of the answer."""
    host, port = pa.origin.removeprefix('http://').split(':')
    with socket.create_connection((host, int(port)), timeout=10) as s:
        s.sendall(request.replace('\n', '\nConnection: close\n', 1).replace('\n', '\r\n').encode('latin-1'))
        answer = b''.join(iter(lambda: s.recv(65536), b'')).decode('latin-1')
    head, _, body = answer.partition('\r\n\r\n')
    return int(head.split(' ', 2)[1]) if head else 0, head.lower(), body


def test_only_the_screens_are_served(pa):
    assert raw(pa, 'GET / HTTP/1.1\nHost: localhost\n\n')[2] == 'the page'
    assert raw(pa, 'GET /assets/a.js HTTP/1.1\nHost: localhost\n\n')[2] == 'a script'
    assert raw(pa, 'GET /planner/today HTTP/1.1\nHost: localhost\n\n')[2] == 'the page'
    ups = ['../', '%2e%2e/', '..%2f', '%2e%2e%2f', '..%5c', '..\\', '..;/', '%252e%252e%252f', '.%2e/', '....//', '..%c0%af', '..%00/']
    tried = [start + up * n + name for start in ('/', '//', '/assets/', '/./') for up in ups for n in (1, 2, 5)
             for name in ('secret.txt', 'dist-other/secret.txt', 'etc/passwd')]
    tried += ['/link.txt', '//etc/passwd', '/%2fetc%2fpasswd', '/etc/passwd', 'file:///etc/passwd', '/%00', '/assets/%00', '/assets/a.js%00', '/assets', '/assets/',
              '/index.html/', '/index.html/../../secret.txt', '/' + 'a' * 5000, '/%ff', '/%']
    for path in tried:
        status, _, body = raw(pa, f'GET {path} HTTP/1.1\nHost: localhost\n\n')
        assert status in (200, 400, 404, 405), (path, status, body)
        assert 'SECRET' not in body and 'root:' not in body, path
        assert body in ('the page', 'a script') or status != 200, (path, body)


def test_only_known_names_of_this_computer_are_answered(pa):
    def ask(*lines: str, path: str = '/api/status') -> int:
        return raw(pa, '\n'.join([f'GET {path} HTTP/1.1', *lines, '', '']))[0]
    for host in ('localhost', 'LOCALHOST', 'localhost:4410', '127.0.0.1', '127.0.0.1:1', '[::1]:4410'):
        assert ask(f'Host: {host}') == 200, host
    for host in ('evil.test', 'localhost.evil.test', 'evil.test:4410', 'localhost:4410.evil.test', 'localhost@evil.test', 'evil.test#localhost', 'localhost, evil.test',
                 'localhost:4410:4410', '127.0.0.1.evil.test', '0.0.0.0', '127.1', '2130706433', '192.168.1.2', '::1', '[::ffff:127.0.0.1]', '.localhost', ''):
        assert ask(f'Host: {host}') in (400, 403), host
    assert ask() in (400, 403)
    assert ask('Host: localhost', 'Host: evil.test') == 400
    assert ask('Host: evil.test', path='http://localhost/api/status') in (400, 403)


def test_other_websites_get_no_permission_for_anything(pa):
    """A browser asks first before it sends PA's own header for another website. PA never says yes."""
    for method in ('POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'PROPFIND', 'post'):
        for more in ('Origin: https://evil.test\nAccess-Control-Request-Method: POST\nAccess-Control-Request-Headers: x-pa', 'x-pa: 0', 'x-pa: 1, 0', 'x-pa:'):
            status, head, _ = raw(pa, f'{method} /api/setup HTTP/1.1\nHost: localhost\n{more}\nContent-Length: 0\n\n')
            assert status in (400, 403), (method, more, status)
            assert 'access-control-' not in head
    assert 'access-control-' not in raw(pa, 'GET /api/status HTTP/1.1\nHost: localhost\nOrigin: https://evil.test\n\n')[1]


def test_requests_that_two_servers_could_read_differently_are_refused(pa):
    begin = 'POST /api/login HTTP/1.1\nHost: localhost\nx-pa: 1\nContent-Type: application/json\n'
    for more in ('Content-Length: 5\nTransfer-Encoding: chunked\n\n0\n\nGET /api/me HTTP/1.1\nHost: localhost\n\n', 'Content-Length: 5\nContent-Length: 6\n\nabcdef',
                 'Content-Length: -1\n\n', 'Transfer-Encoding: x\n\n', 'Content-Length : 2\n\n{}'):
        status, _, body = raw(pa, begin + more)
        assert status == 400 and body.count('HTTP/1.1') == 0, (more, status, body)


HEADERS = {
    'content-security-policy': r"default-src 'self';.*object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff', 'x-frame-options': 'deny', 'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin',
}


def test_every_answer_protects_itself(pa):
    asked = {
        '/': 200, '/assets/a.js': 200, '/planner/today': 200, '/assets/none.js': 404, '/api/status': 200, '/api/none': 404, '/api/me': 401, '/api/login': 404,
        '/?state=x&code=y': 400, '/?state=%3Cscript%3E&error=%3Cscript%3E': 400}
    for path, expected in asked.items():
        for host, status in (('localhost', expected), ('evil.test', 403)):
            got, head, body = raw(pa, f'GET {path} HTTP/1.1\nHost: {host}\n\n')
            assert got == status, (path, host, got)
            for name, value in HEADERS.items():
                assert len(re.findall(f'^{name}: {value}\r?$', head, re.M)) == 1, (path, host, name)
            assert not re.search('^(server|x-powered-by):', head, re.M)
            assert '<script>' not in body
            if path.startswith('/api/'):
                assert 'cache-control: no-store' in head


# Hostile values

NASTY = ["'", '"', "' or 1=1 --", "'; drop table pa_app cascade; --", "'||pg_sleep(9)||'", '1; select pg_sleep(9)', '$1', '$99', '%s', '%(x)s', '%', '{}', '{0.__class__}', '\\',
         "\\'", '\0', 'a\0b', '\ud800', '\u202e', '../../etc/passwd', '..', '%00', '<script>alert(1)</script>', '=1+1', '1e999', 'NaN', 'Infinity', '9' * 5000, 'null', '', ' ',
         'x' * 100_000, 'é' * 300, '0', '-1', '99999999999999999999', '2026-02-30', '0000-00-00', '9999-12-31', '10000-01-01', '2026-13', '25:61', '２０２６-１２-２５',
         'FREQ=SECONDLY', 'FREQ=DAILY;COUNT=99999999', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30', '9999-12-31T23:59:59Z', '0001-01-01T00:00:00Z', '/etc/passwd', 'posixrules']
ODD = [0, -1, 1, 2**31, 2**53, 2**63, 10**400, 1.5, 1e308, -1e308, 1e-308, True, False, None, [], {}, [[]], [None], ['x'], {'x': 1}, [1] * 3000]

#: What fits a field of this name. Most fields are text with rules of their own that the description does not tell.
FITS = {
    'date': '2026-12-25', 'due': '2026-12-25', 'from': '2026-12-01', 'to': '2026-12-31', 'dateFrom': '2026-12-01', 'dateTo': '2026-12-31', 'today': '2026-12-25',
    'statement_date': '2026-12-25', 'due_date': '2026-12-25', 'paid_on': '2026-12-25', 'time': '10:30', 'due_time': '10:30', 'remind_at': '10:30',
    'day_start': '08:00', 'day_end': '20:00', 'task_reminder': '09:00', 'zone': 'Asia/Kolkata', 'time_zone': 'Asia/Kolkata', 'start': '2026-12-25T10:00:00Z',
    'end': '2026-12-25T11:00:00Z', 'all_day': False, 'rule': 'FREQ=WEEKLY;BYDAY=MO', 'last4': '1234', 'days': None, 'times': 3, 'reminders': [10], 'since': '2026-12-01T00:00:00Z',
    'q': 'text', 'by': 'card', 'text': '25/12/2026,TEA SHOP,120.00', 'minutes': 30, 'length': 60, 'parent_id': None,
}
#: Which table the number in an address belongs to, and the number in a field.
RECORDS = {'cards': 'cc_card', 'statements': 'cc_statement', 'transactions': 'cc_transaction', 'calendars': 'pl_calendar', 'events': 'pl_event where series_id is null and deleted_at is null',
           'tasks': 'pl_task where parent_id is null and done_at is null and deleted_at is null', 'lists': 'pl_list', 'habits': 'pl_habit'}
FIELDS = {'card_id': 'cards', 'card': 'cards', 'calendar_id': 'calendars', 'list_id': 'lists', 'before': 'tasks'}


class Fuzz:
    """Requests that would work, most of them with something nasty in one place."""

    def __init__(self, pa: Pa, seed: int):
        self.pa, self.r, self.path, self.undo = pa, random.Random(seed), '', 'x'
        self.newest: dict[str, int | None] = {}

    def look(self):
        """The newest record of each kind. There is always one to work on."""
        every = ', '.join(f'(select max(id) from {table}) {kind}' for kind, table in RECORDS.items())
        find = lambda: self.pa.run(self.pa.db.one(f'select {every}'))  # noqa: E731
        self.newest = find()
        for kind, body in (('cards', {'name': f'Card {self.r.random()}'}), ('habits', {'name': 'Run', 'color': '#257de0', 'days': [1], 'times': None, 'remind_at': None}),
                           ('tasks', {'title': 'Call'}), ('events', {'title': 'Tea', 'rule': 'FREQ=DAILY', 'when': {'all_day': True, 'start': '2026-12-01', 'end': '2026-12-01', 'time_zone': 'UTC'}}),
                           ('statements', {'period': f'2026-{self.r.randint(1, 12):02}'}), ('transactions', [{'date': '2026-12-25', 'merchant': 'Tea', 'category': 'Dining', 'amount': 5, 'kind': 'debit'}])):
            if self.newest[kind] is None:
                app_, place = 'planner' if RECORDS[kind].startswith('pl') else 'credit-card', kind
                if kind == 'events':
                    body['calendar_id'] = self.newest['calendars']
                if kind == 'statements':
                    body['card_id'] = self.newest['cards']
                if kind == 'transactions':
                    place = f'statements/{self.newest["statements"]}/transactions'
                self.pa.ok('POST', f'/apps/{app_}/{place}', body)
                self.newest = find()

    def fitting(self, name: str, about: dict):
        """A value the field accepts, as far as its description and its name tell."""
        while '$ref' in about:
            about = API['components']['schemas'][about['$ref'].rsplit('/', 1)[1]]
        if 'enum' in about or 'const' in about:
            return self.r.choice(about.get('enum') or [about['const']])
        if name in FIELDS and about.get('type') != 'array':
            return self.newest[FIELDS[name]]
        if name == 'undo':
            return self.undo
        if name == 'origin':
            return self.r.choice(['2026-12-25', '2026-12-26', None])
        if name == 'ids':
            return [self.newest['tasks' if 'tasks' in self.path else 'transactions'], self.r.randint(1, 9)]
        if name == 'period' or (name in ('from', 'to') and 'credit-card' in self.path):
            return f'2026-{self.r.randint(1, 12):02}'
        if name == 'to' and 'calendars' in self.path:
            return self.newest['calendars']
        for either in ('anyOf', 'oneOf'):
            if either in about and name not in FITS:
                return self.fitting(name, self.r.choice(about[either]))
        if about.get('type') == 'object' or 'properties' in about:
            return {key: self.fitting(key, of) for key, of in about.get('properties', {}).items() if key in about.get('required', []) or self.r.random() < 0.6}
        if name == 'color':
            return self.r.randint(1, 8) if about.get('type') == 'integer' else '#257de0'
        if name in FITS:
            return FITS[name]
        match about.get('type'):
            case 'array':
                return [self.fitting(name if name in FIELDS else '', about.get('items', {})) for _ in range(self.r.randint(1, 2))]
            case 'integer' | 'number':
                return self.r.randint(int(max(about.get('minimum', 1), 0)), int(min(about.get('maximum', 3), 3))) if about.get('minimum', 1) <= 3 else about['minimum']
            case 'boolean':
                return self.r.random() < 0.5
            case 'null':
                return None
        return f'some text {self.r.randint(1, 99)}'

    def spoiled(self, value):
        """The same with something nasty in one place."""
        inside = list(value) if isinstance(value, dict) else list(range(len(value))) if isinstance(value, list) else []
        if not inside or self.r.random() < 0.1:
            return self.r.choice(NASTY if self.r.random() < 0.6 else ODD)
        at, copy = self.r.choice(inside), value.copy()
        copy[at] = self.spoiled(copy[at])
        return copy

    def request(self, path: str, about: dict) -> tuple[str, object]:
        self.path, body, query = path, None, []
        if 'requestBody' in about:
            [(_, form)] = about['requestBody']['content'].items()
            body = self.fitting('', form['schema'])
            if self.r.random() < 0.6:
                body = self.spoiled(body)
        for p in about.get('parameters', []):
            nasty = self.r.random() < 0.1
            if p['in'] == 'path':
                kind = path.split('/{id}')[0].split('/')[-1]
                value = self.r.choice(NASTY[:25]) if nasty else '2026-12-25' if p['name'] == 'day' else self.newest.get(kind) or 'planner'
                path = path.replace(f'{{{p["name"]}}}', quote(str(value).encode('utf-8', 'surrogatepass'), safe='') or '1')
            elif p.get('required') or self.r.random() < 0.3:
                value = self.r.choice(NASTY) if nasty else self.fitting(p['name'], p['schema'])
                for one in value if isinstance(value, list) else [value]:
                    query.append(f'{quote(p["name"])}={quote(str("" if one is None else one)[:3000].encode("utf-8", "surrogatepass"))}')
        return path.removeprefix('/api') + ('?' + '&'.join(query) if query else ''), body


def tables(pa: Pa) -> list[dict]:
    return pa.rows("select table_name, column_name, data_type from information_schema.columns where table_schema='public' order by 1, 2")


#: These end the session or never end themselves, change the password, or go to Google.
NOT_NOW = {'/api/logout', '/api/logout-all', '/api/password', '/api/sign-in', '/api/apps/planner/stream', '/api/apps/{id}/disable'}


@pytest.mark.parametrize('seed', range(4))
def test_hostile_values_never_get_through(pa, seed):
    fuzz, slowest, statuses = Fuzz(pa, seed), 0, Counter()
    turn(pa, 'enable')
    before = tables(pa)
    asked = [a for a in ADDRESSES if a[1] not in NOT_NOW and (a[0], a[1]) not in FRONT_DOOR]
    for _ in range(8):
        fuzz.r.shuffle(asked)
        for method, path, about in asked:
            fuzz.look()
            ask, body = fuzz.request(path, about)
            since = time.monotonic()
            r = pa.call(method, ask, body)
            slowest = max(slowest, time.monotonic() - since)
            statuses[r.status // 100] += 1
            fuzz.undo = r.data.get('undo', fuzz.undo) if isinstance(r.data, dict) else fuzz.undo
            assert r.status < 500, (method, ask[:300], str(body)[:600], r.status, r.data)
    assert tables(pa) == before
    assert slowest < 5
    assert statuses[2] > 200, statuses  # enough of them came through to mean something


def test_a_mistake_of_pas_own_tells_nothing_about_it(pa, caplog):
    turn(pa, 'enable')
    pa.rows('alter table cc_card rename to something_else')
    r = pa.call('GET', '/apps/credit-card/meta')
    assert (r.status, r.data) == (500, {'error': 'Something went wrong on the server'})
    assert HEADERS.keys() <= r.headers.keys()
    pa.rows('alter table something_else rename to cc_card')
    pa.ok('GET', '/apps/credit-card/meta')  # PA goes on, on the same connection
    assert 'GET /api/apps/credit-card/meta' in caplog.text and 'UndefinedTable' in caplog.text
