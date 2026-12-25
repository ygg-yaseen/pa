"""A stand-in for Google Calendar, made after its documentation. It keeps everything in memory."""

import copy
import json
import re
import secrets
import socket
import threading
from base64 import urlsafe_b64encode
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
from zoneinfo import ZoneInfo

from modules.planner.days import date_of, day_of
from modules.planner.series import Series, comes_at, occurrences
from modules.planner.zone import DAY, iso, moment, plain

from ..client import NEEDED
from ..convert import words_of

#: The kind of file Google offers for download, with made-up contents
KEY_FILE = {'installed': {'client_id': '1234-made-up.apps.googleusercontent.com', 'client_secret': 'not-a-real-secret', 'project_id': 'made-up'}}
ZONE = 'Asia/Kolkata'


class Refusal(Exception):
    def __init__(self, status: int, reason: str, message: str = ''):
        super().__init__(message or reason)
        self.status, self.reason, self.message = status, reason, message or reason


@dataclass
class Failure:
    """The next answer, instead of the real one. Without a status the line breaks: before the request was heard, or
    `after` it was done."""
    status: int = 0
    reason: str = ''
    match: str = ''
    after: bool = False


def ms(t: dict) -> int:
    return day_of(t['date']) * DAY if t.get('date') else moment(t['dateTime'])


def _time_at(at: int, like: dict) -> dict:
    """Google writes moments on the clock of the calendar."""
    if like.get('date'):
        return {'date': date_of(at // DAY)}
    return {'dateTime': datetime.fromtimestamp(at / 1000, ZoneInfo(ZONE)).isoformat(timespec='seconds'), 'timeZone': like.get('timeZone')}


def _stamp(at: int, like: dict) -> str:
    return re.sub('[-:]', '', date_of(at // DAY) if like.get('date') else plain(at))


def _series(e: dict) -> Series:
    lines = e.get('recurrence') or []
    first = next((n for n, line in enumerate(lines) if line.startswith('RRULE:')), None)
    return Series(bool(e['start'].get('date')), ms(e['start']), ms(e['end']), e['start'].get('timeZone') or 'UTC',
                  None if first is None else lines[first][6:], tuple(line for n, line in enumerate(lines) if n != first))


def _planned(e: dict, at: int) -> bool:
    return comes_at(_series(e), at)


def _check(e: dict):
    s, t = e.get('start'), e.get('end')
    if not s or not t:
        raise Refusal(400, 'required', 'Missing start or end time.')
    if bool(s.get('date')) == bool(s.get('dateTime')) or bool(t.get('date')) == bool(t.get('dateTime')) or bool(s.get('date')) != bool(t.get('date')):
        raise Refusal(400, 'invalid', 'Invalid start or end time.')
    if ms(t) < ms(s) or (s.get('date') and ms(t) == ms(s)):
        raise Refusal(400, 'timeRangeEmpty', 'The specified time range is empty.')
    if lines := e.get('recurrence'):
        if not s.get('date') and not (s.get('timeZone') and t.get('timeZone')):
            raise Refusal(400, 'required', 'Missing time zone definition for start time.')
        wrong_until = r'UNTIL=\d{8}T' if s.get('date') else r'UNTIL=\d{8}(;|$)'
        for line in lines:
            if not re.match('(RRULE|EXRULE|RDATE|EXDATE)[:;]', line) or ('COUNT' in line and 'UNTIL' in line) or re.search(wrong_until, line):
                raise Refusal(400, 'invalid', 'Invalid recurrence rule.')
    r = e.get('reminders') or {}
    if len(r.get('overrides') or []) > 5 or (r.get('useDefault') and r.get('overrides')):
        raise Refusal(400, 'cannotUseDefaultRemindersAndSpecifyOverride', 'Cannot specify both default reminders and overrides at the same time.')
    if 'colorId' in e and not re.fullmatch('[1-9]|1[01]', e['colorId']):
        raise Refusal(400, 'invalid', 'Invalid color')


def _drop(o: dict) -> dict:
    """None takes something away."""
    return {name: _drop(v) if isinstance(v, dict) else v for name, v in o.items() if v is not None}


def _mix(a: dict, b: dict) -> dict:
    """Everything else replaces what was there."""
    return _drop(a | {name: _mix(a[name], v) if isinstance(v, dict) and a.get(name) else v for name, v in b.items()})


def _outward(e: dict) -> dict:
    keep = e.keys() - {'seq'} if e['status'] != 'cancelled' else {'id', 'status', 'etag', 'recurringEventId', 'originalStartTime'}
    return {name: v for name, v in e.items() if name in keep}


def line_of(start: int, end: int, all_day: bool, e: dict) -> str:
    """An event as a line that can be compared."""
    return ' | '.join([iso(start), iso(end), 'day' if all_day else 'time', e['title'], e['notes'] or '-', e['location'] or '-', str(e['color'] or '-'),
                       'busy' if e['busy'] else 'free', 'usual' if e['reminders'] is None else '+'.join(map(str, e['reminders'])) or 'none'])


class Pretend:
    def __init__(self):
        self.calendars: dict[str, dict] = {}
        self.events: dict[str, dict[str, dict]] = {}
        #: What Google does with changed occurrences when their series moves: it drops them without a word, or it keeps those that still fit.
        self.drops_on_move = True
        self.page_size = 4
        self.requests: list[str] = []
        self.failures: list[Failure] = []
        self.offline = self.signed_out = False
        self.deleted_key = ''
        self.oldest_token = 0.0
        self.scopes = ' '.join(NEEDED)
        self.email = 'someone@example.com'
        self.revoked: list[str] = []
        self.mails: list[str] = []
        self._seq = 1
        self._ticks = 0
        self._passes: set[str] = set()
        self._codes: dict[str, tuple[str, str]] = {}
        self._refreshes: set[str] = set()
        self._lock = threading.RLock()
        self._server = ThreadingHTTPServer(('127.0.0.1', 0), type('Handler', (_Handler,), {'google': self}))
        self._server.daemon_threads = True
        self.url = f'http://127.0.0.1:{self._server.server_port}'
        threading.Thread(target=self._server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True).start()

    def close(self):
        self._server.shutdown()
        self._server.server_close()

    def __enter__(self):
        """Nothing changes while somebody is looking."""
        self._lock.acquire()
        return self

    def __exit__(self, *_):
        self._lock.release()

    def _next(self) -> int:
        self._seq += 1
        return self._seq

    def _etag(self) -> str:
        self._ticks += 1
        return f'"{self._ticks}"'

    # Somebody using Google

    def calendar(self, id: str, **more):
        self.calendars[id] = {'id': id, 'summary': id, 'backgroundColor': '#0b8043', 'accessRole': 'owner', 'selected': True, 'timeZone': ZONE,
                              'defaultReminders': [{'method': 'popup', 'minutes': 30}]} | more
        self.events[id] = {}

    def consent(self, url: str, email: str | None = None) -> str:
        """Says yes on Google's page. Gives the address the browser is sent to."""
        q = {name: v[0] for name, v in parse_qs(urlsplit(url).query).items()}
        assert (q['response_type'], q['code_challenge_method'], q['access_type']) == ('code', 'S256', 'offline'), 'Google would not accept this address'
        self.email = email or self.email
        code = secrets.token_hex(8)
        self._codes[code] = q['code_challenge'], q['redirect_uri']
        return f'{q["redirect_uri"]}/?' + urlencode({'state': q['state'], 'code': code, 'scope': self.scopes})

    def expire_passes(self):
        """They run out after an hour."""
        self._passes.clear()

    def _find(self, id: str) -> dict[str, dict]:
        id = self.email if id == 'primary' else id
        if id not in self.calendars:
            raise Refusal(404, 'notFound', 'Not Found')
        return self.events[id]

    def _keep(self, cal: str, e: dict, quiet: bool = False) -> dict:
        _check(e)
        kept = copy.deepcopy(e) | {'etag': self._etag(), 'updated': e['updated'] if quiet else iso(int(datetime.now(UTC).timestamp() * 1000)), 'seq': self._next()}
        if 'summary' in kept:
            kept['summary'] = kept['summary'].strip()
        for name in ('start', 'end'):
            if kept[name].get('dateTime'):
                kept[name] = _time_at(ms(kept[name]), {'timeZone': kept[name].get('timeZone') or self.calendars[cal]['timeZone']})
        self._find(cal)[kept['id']] = kept
        return kept

    def _virtual(self, cal: str, id: str) -> dict | None:
        """An occurrence as it would be if nobody had touched it."""
        m = re.fullmatch(r'(.*)_(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)Z)?', id)
        master = m and self._find(cal).get(m[1])
        if not master or not master.get('recurrence') or master['status'] == 'cancelled' or bool(m[5]) == bool(master['start'].get('date')):
            return None
        day = f'{m[2]}-{m[3]}-{m[4]}'
        start = moment(f'{day}T{m[5]}:{m[6]}:{m[7]}Z') if m[5] else day_of(day) * DAY
        if not _planned(master, start):
            return None
        return {name: v for name, v in master.items() if name not in ('recurrence', 'seq')} | {
            'id': id, 'recurringEventId': m[1], 'originalStartTime': _time_at(start, master['start']),
            'start': _time_at(start, master['start']), 'end': _time_at(start + ms(master['end']) - ms(master['start']), master['end'])}

    def read(self, cal: str, id: str) -> dict:
        e = self._find(cal).get(id) or self._virtual(cal, id)
        if not e:
            raise Refusal(404, 'notFound', 'Not Found')
        return e

    def insert(self, cal: str, body: dict) -> dict:
        with self:
            id = body.get('id') or secrets.token_hex(13)
            if not re.fullmatch('[a-v0-9]{5,1024}', id):
                raise Refusal(400, 'invalid', 'Invalid resource id value.')
            self._find(cal)
            if any(id in events for events in self.events.values()):
                raise Refusal(409, 'duplicate', 'The requested identifier already exists.')
            return self._keep(cal, {'status': 'confirmed', 'eventType': 'default', 'reminders': {'useDefault': True}} | _drop(body) | {
                'id': id, 'iCalUID': f'{id}@google.com', 'htmlLink': f'https://www.google.com/calendar/event?eid={id}', 'organizer': {'self': True}})

    def patch(self, cal: str, id: str, body: dict, if_match: str | None = None) -> dict:
        with self:
            events, old = self._find(cal), self.read(cal, id)
            if if_match and if_match != old['etag']:
                raise Refusal(412, 'conditionNotMet', 'Precondition Failed')
            if old['status'] == 'cancelled' and body.get('status') != 'confirmed':
                raise Refusal(410, 'deleted', 'Resource has been deleted')
            if not old.get('organizer', {}).get('self') and body.keys() - {'colorId', 'reminders', 'transparency', 'status'}:
                raise Refusal(403, 'forbiddenForNonOrganizer', 'Shared properties can only be changed by the organizer of the event.')
            full = old
            if old['status'] == 'cancelled' and 'recurringEventId' in old:
                full = self._virtual(cal, id) | {'start': old['start'], 'end': old['end']}
            next_ = _mix(full, body)
            if 'recurringEventId' in old and next_.get('recurrence'):
                raise Refusal(400, 'invalid', 'An occurrence cannot repeat.')
            kept = self._keep(cal, next_, quiet=body.keys() <= {'reminders'})

            def when(e):
                return ms(e['start']), ms(e['end']), e['start'].get('timeZone'), bool(e['start'].get('date')), e.get('recurrence')
            if 'recurringEventId' not in old and when(old) != when(kept):
                for x in [x for x in events.values() if x.get('recurringEventId') == id]:
                    first = x['originalStartTime']
                    if self.drops_on_move or not kept.get('recurrence') or bool(first.get('date')) != bool(kept['start'].get('date')) or not _planned(kept, ms(first)):
                        del events[x['id']]
            return kept

    def remove(self, cal: str, id: str):
        with self:
            events, old = self._find(cal), self.read(cal, id)
            if old['status'] == 'cancelled':
                raise Refusal(410, 'deleted', 'Resource has been deleted')
            events[id] = old | {'status': 'cancelled', 'etag': self._etag(), 'updated': iso(int(datetime.now(UTC).timestamp() * 1000)), 'seq': self._next()}
            for x in [x for x in events.values() if x.get('recurringEventId') == id]:
                del events[x['id']]

    def _move(self, start: str, id: str, to: str) -> dict:
        a, b, e = self._find(start), self._find(to), self.read(start, id)
        if 'recurringEventId' in e:
            raise Refusal(400, 'cannotChangeOrganizerOfInstance', 'Cannot change the organizer of an instance.')
        if e['eventType'] != 'default' or not e.get('organizer', {}).get('self'):
            raise Refusal(403, 'forbidden', 'This event cannot be moved.')
        for x in [x for x in a.values() if x.get('recurringEventId') == id]:
            b[x['id']] = a.pop(x['id']) | {'seq': self._next()}
        a[id] = e | {'status': 'cancelled', 'seq': self._next()}
        b[id] = e | {'etag': self._etag(), 'updated': iso(int(datetime.now(UTC).timestamp() * 1000)), 'seq': self._next()}
        return b[id]

    def shown(self, cal: str, since: int, until: int) -> list[str]:
        """What a calendar shows between two moments, as a list that can be compared."""
        with self:
            every, lines = list(self._find(cal).values()), []
            for e in every:
                if e['status'] == 'cancelled':
                    continue
                s, r = _series(e), e.get('reminders') or {}
                as_pa = {'title': e.get('summary', ''), 'notes': words_of(e['description']) if e.get('description') else None, 'location': e.get('location'),
                         'color': e.get('colorId'), 'busy': e.get('transparency') != 'transparent',
                         'reminders': None if r.get('useDefault') else [o['minutes'] for o in r.get('overrides') or []]}
                taken = {ms(x['originalStartTime']) for x in every if x.get('recurringEventId') == e['id']}
                for at in occurrences(s, since, until) if s.repeats else [s.start]:
                    if at not in taken and at < until and (at + s.length > since or at >= since):
                        lines.append(line_of(at, at + s.length, s.all_day, as_pa))
            return sorted(lines)

    # The addresses PA calls

    def answer(self, method: str, address: str, headers, body: str) -> tuple[int, dict | None]:
        url = urlsplit(address)
        q = {name: v[0] for name, v in parse_qs(url.query).items()}
        if url.path == '/token':
            return self._tokens({name: v[0] for name, v in parse_qs(body).items()})
        if url.path == '/revoke':
            token = parse_qs(body)['token'][0]
            self.revoked.append(token)
            self._refreshes.discard(token)
            self._passes.clear()
            return 200, {}
        if (headers.get('authorization') or '').removeprefix('Bearer ') not in self._passes:
            raise Refusal(401, 'authError', 'Invalid Credentials')
        if q.get('sendUpdates', 'none') != 'none':
            self.mails.append(f'{method} {url.path}')
        path, given = [unquote(part) for part in url.path.removeprefix('/calendar/v3').split('/')[1:]], json.loads(body) if body else {}
        if path[0] == 'users':
            every = [c | ({'primary': True} if c['id'] == self.email else {}) for c in self.calendars.values()]
            if path[-1] == 'primary':
                return 200, next(c for c in every if c['id'] == self.email)
            return 200, self._page(every, q)
        _, cal, _, *rest = path
        self._find(cal)
        if method != 'GET' and self.calendars[cal]['accessRole'] not in ('owner', 'writer'):
            raise Refusal(403, 'requiredAccessLevel', 'You need to have writer access to this calendar.')
        match method, rest:
            case 'GET', []:
                return 200, self._list(cal, q)
            case 'POST', []:
                return 200, _outward(self.insert(cal, given))
            case 'POST', [id, 'move']:
                return 200, _outward(self._move(cal, id, q['destination']))
            case 'GET', [id, 'instances']:
                master, at = self.read(cal, id), q['originalStart']
                if master['status'] == 'cancelled':
                    raise Refusal(410, 'deleted', 'Resource has been deleted')
                one = f'{id}_{_stamp(day_of(at) * DAY if len(at) == 10 else moment(at), master["start"])}'
                e = self._find(cal).get(one) or self._virtual(cal, one)
                return 200, {'items': [_outward(e)] if e else []}
            case 'GET', [id]:
                return 200, _outward(self.read(cal, id))
            case 'PATCH', [id]:
                return 200, _outward(self.patch(cal, id, given, headers.get('if-match')))
            case 'DELETE', [id]:
                self.remove(cal, id)
                return 204, None
        raise Refusal(405, 'methodNotAllowed')

    def _tokens(self, form: dict) -> tuple[int, dict]:
        if not form.get('client_id', '').endswith('.apps.googleusercontent.com') or form.get('client_secret') != KEY_FILE['installed']['client_secret']:
            return 401, {'error': 'invalid_client'}
        if form['client_id'] == self.deleted_key:
            return 401, {'error': 'deleted_client'}
        more = {}
        if form['grant_type'] == 'authorization_code':
            challenge, back = self._codes.pop(form['code'], (None, None))
            proof = urlsafe_b64encode(sha256(form['code_verifier'].encode()).digest()).decode().rstrip('=')
            if back != form['redirect_uri'] or challenge != proof:
                return 400, {'error': 'invalid_grant'}
            more = {'refresh_token': secrets.token_hex(8)}
            self._refreshes.add(more['refresh_token'])
        elif self.signed_out or form['refresh_token'] not in self._refreshes:
            return 400, {'error': 'invalid_grant'}
        access = secrets.token_hex(8)
        self._passes.add(access)
        return 200, {'access_token': access, 'expires_in': 3600, 'scope': self.scopes, 'token_type': 'Bearer'} | more

    def _page(self, items: list, q: dict) -> dict:
        at = int(q.get('pageToken') or 0)
        end = at + min(self.page_size, int(q.get('maxResults') or 250))
        return {'items': items[at:end]} | ({'nextPageToken': str(end)} if end < len(items) else {})

    def _list(self, cal: str, q: dict) -> dict:
        token, uid = q.get('syncToken'), q.get('iCalUID')
        since = int(token[1:]) if token else -1
        if token and uid:
            raise Refusal(400, 'invalid', 'Sync token cannot be used with this.')
        if token and since < self.oldest_token:
            raise Refusal(410, 'fullSyncRequired', 'Sync token is no longer valid, a full sync is required.')
        found = [_outward(e) for e in self._find(cal).values() if (not uid or e.get('iCalUID') == uid)
                 and (e['seq'] > since if token else e['status'] != 'cancelled' or 'recurringEventId' in e or q.get('showDeleted') == 'true')]
        page = self._page(found, q)
        return page if 'nextPageToken' in page or uid else page | {'nextSyncToken': f's{self._seq}'}


class _Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    google: Pretend

    def _serve(self):
        body = self.rfile.read(int(self.headers.get('content-length') or 0)).decode()
        google, what = self.google, f'{self.command} {self.path.split("?")[0].removeprefix("/calendar/v3")}'
        with google:
            google.requests.append(what)
            failure = next((f for f in google.failures if re.search(f.match, what)), None)
            if failure:
                google.failures.remove(failure)
            if google.offline or (failure and not failure.after and not failure.status):
                self._break()
                return
            if failure and not failure.after:
                self._send(*_refused(failure.status, failure.reason, failure.reason))
                return
            try:
                status, said = google.answer(self.command, self.path, self.headers, body)
            except Refusal as e:
                status, said = _refused(e.status, e.reason, e.message)
            if failure:  # it was done, but nobody heard
                self._break()
            else:
                self._send(status, said)

    do_GET = do_POST = do_PATCH = do_DELETE = _serve

    def _send(self, status: int, said: dict | None):
        text = b'' if said is None else json.dumps(said).encode()
        self.send_response(status)
        self.send_header('content-type', 'application/json')
        if status != 204:
            self.send_header('content-length', str(len(text)))
        self.end_headers()
        self.wfile.write(text)

    def _break(self):
        self.close_connection = True
        self.connection.shutdown(socket.SHUT_RDWR)

    def log_message(self, *_):
        pass


def _refused(status: int, reason: str, message: str) -> tuple[int, dict]:
    return status, {'error': {'code': status, 'message': message, 'errors': [{'domain': 'global', 'reason': reason, 'message': message}]}}

