"""Things are changed at random, in PA, in Google or in both at the same time, with a line that breaks now and then.

To try other changes: SEED=7 ROUNDS=100 python -m pytest modules/planner_google/tests/test_mix.py
"""

import os
import random
import re

import pytest

from modules.planner.days import date_of, day_of
from modules.planner.zone import MINUTE, plain

from .conftest import ME, same_lines, timed, whole
from .google import ZONE, Failure, Refusal

SEED, ROUNDS = int(os.environ.get('SEED', '20261225')), int(os.environ.get('ROUNDS', '30'))
RULES = ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,WE,FR', 'FREQ=DAILY;INTERVAL=2;COUNT=9', 'FREQ=WEEKLY;UNTIL=20270115', 'FREQ=MONTHLY;BYDAY=2TU']
HOUR = 60 * MINUTE


class Hands:
    """Somebody who changes this and that."""

    def __init__(self, side, seed):
        self.side, self.google, self.any = side, side.google, random.Random(seed)
        self.undos, self.count = [], 0

    def one_in(self, n) -> bool:
        return self.any.randrange(n) == 0

    def title(self) -> str:
        self.count += 1
        return f't{self.count}'

    def when(self) -> dict:
        day, hour = day_of('2026-12-01') + self.any.randrange(40), self.any.randrange(20)
        if self.one_in(4):
            return whole(date_of(day), date_of(day + self.any.randrange(3)))
        at = day * 24 * HOUR + hour * HOUR
        return timed(plain(at), plain(at + self.any.randint(1, 4) * HOUR))

    def change(self) -> dict:
        o = {}
        if self.one_in(2):
            o['title'] = self.title()
        if self.one_in(3):
            o['notes'] = self.any.choice([None, 'a', 'b\nc'])
        if self.one_in(4):
            o['color'] = self.any.choice([None, 1, 11])
        if self.one_in(4):
            o['reminders'] = self.any.choice([None, [], [5], [0, 60]])
        if self.one_in(4):
            o['busy'] = self.one_in(2)
        return o | {'when': self.when()} if not o or self.one_in(2) else o

    def seen(self) -> list[dict]:
        id = self.side.id_of(ME)
        return [e for e in self.side.events('2026-12-01', '2027-01-20') if e['calendar_id'] == id and re.match(r't\d', e['title'])]

    def in_pa(self):
        every, kind = self.seen(), self.any.randrange(10)
        if kind < 3 or not every:
            self.side.add(self.title(), self.when(), **{'rule': self.any.choice(RULES)} if self.one_in(2) else {})
            return
        if kind == 9 and self.undos:
            self.side.call('POST', '/undo', self.undos.pop())
            return
        e = self.any.choice(every)
        scope = self.any.choice(['one', 'one', 'following', 'all']) if e['repeats'] else 'all'
        if kind < 7:
            more = {'rule': self.any.choice([*RULES, None])} if scope != 'one' and e['repeats'] and self.one_in(5) else {}
            r = self.side.call('PATCH', f'/events/{e["event"]}', {'origin': e['origin'], 'scope': scope} | self.change() | more)
        else:
            r = self.side.call('DELETE', f'/events/{e["event"]}?scope={scope}' + (f'&origin={e["origin"]}' if e['origin'] else ''))
        assert r.status < 500, r.data
        if r.status < 300:
            self.undos.append({'undo': r.data['undo']})

    def in_google(self):
        with self.google:
            every = [e for e in self.google.events[ME].values() if e['status'] != 'cancelled' and 'recurringEventId' not in e and re.match(r't\d', e.get('summary') or '')]
        kind = self.any.randrange(8)
        if kind < 2 or not every:
            more = {'recurrence': [f'RRULE:{self.any.choice([r for r in RULES if "UNTIL" not in r])}']} if self.one_in(2) else {}
            self.google.insert(ME, written({'title': self.title(), 'when': self.when()}) | more)
            return
        e = self.any.choice(every)
        id = e['id']
        if e.get('recurrence') and self.one_in(2):
            ones = [x for x in self.seen() if x['origin'] and x['title'] == e['summary']]
            if not ones:
                return
            id += '_' + re.sub('[-:]', '', self.any.choice(ones)['origin'])
        try:
            if kind < 6:
                self.google.patch(ME, id, written(self.change()))
            else:
                self.google.remove(ME, id)
        except Refusal:
            pass  # it may be gone already

    def finish(self, note):
        """Until nothing is waiting any more."""
        self.google.failures = []
        for _ in range(3):
            s = self.side.settle()
        assert (s['problem'], s['waiting'], s['refused']) == (None, 0, []), note


def written(change: dict) -> dict:
    """The same kind of change, the way Google writes it."""
    names = {'title': 'summary', 'notes': 'description'}
    g = {names[name]: v for name, v in change.items() if name in names}
    if 'color' in change:
        g['colorId'] = change['color'] and str(change['color'])
    if 'busy' in change:
        g['transparency'] = 'opaque' if change['busy'] else 'transparent'
    if 'reminders' in change:
        minutes = change['reminders']
        g['reminders'] = {'useDefault': True, 'overrides': None} if minutes is None else {'useDefault': False, 'overrides': [{'method': 'popup', 'minutes': m} for m in minutes]}
    if w := change.get('when'):
        if w['all_day']:
            g |= {'start': {'date': w['start'], 'dateTime': None, 'timeZone': None}, 'end': {'date': date_of(day_of(w['end']) + 1), 'dateTime': None, 'timeZone': None}}
        else:
            g |= {name: {'dateTime': w[name], 'timeZone': ZONE, 'date': None} for name in ('start', 'end')}
    return g


@pytest.mark.parametrize('who', ['pa', 'google', 'both'])
def test_in_the_end_both_show_the_same(side, who):
    google, hands = side.google, Hands(side, f'{SEED} {who}')
    side.connect()
    for n in range(ROUNDS):
        note = f'({who}, seed {SEED}, round {n})'
        google.drops_on_move = hands.one_in(2)
        for _ in range(hands.any.randint(1, 4)):
            if who == 'pa' or (who == 'both' and hands.one_in(2)):
                hands.in_pa()
            else:
                hands.in_google()
        if hands.one_in(6):
            google.failures.append(Failure(match='^(POST|PATCH|DELETE)', after=hands.one_in(2)))
        google.oldest_token = float('inf') if hands.one_in(12) else 0
        if not hands.one_in(3):
            side.sync()
        google.oldest_token = 0
        if not hands.one_in(3):
            continue
        here, there, asked = side.here(), side.there(), len(google.requests)
        hands.finish(note)
        side.agree(note=note)
        # When nobody else has changed anything, nobody finds anything changed.
        if who == 'pa':
            same_lines(side.here(), here, f'PA before and after {note}')
        if who == 'google':
            same_lines(side.there(), there, f'Google before and after {note}')
            assert not [r for r in google.requests[asked:] if not r.startswith('GET')], note
    hands.finish('at the end')
    side.agree(note='at the end')
