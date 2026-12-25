"""Between PA's way of writing an event and Google's."""

import time

import pytest

from ..convert import from_google, info_of, merge, to_google, words_of

PLAIN = {'start': {'dateTime': '2026-12-25T10:00:00+05:30', 'timeZone': 'Asia/Kolkata'}, 'end': {'dateTime': '2026-12-25T11:00:00+05:30'}}


@pytest.mark.parametrize(('text', 'words'), [
    ('a < b & c &amp; d', 'a < b & c &amp; d'),  # not formatted: it stays as it is
    ('Bring <b>papers</b><br>and &amp; the card', 'Bring papers\nand & the card'),
    ('<p>One</p><p>Two</p>\n<ul><li>a</li><li>b</li></ul>', 'One\nTwo\n\n• a\n• b'),
    ('See <a href="https://example.com/">example.com</a> or <a href="https://example.com/x?a=1&amp;b=2">this page</a>',
     'See example.com or this page (https://example.com/x?a=1&b=2)'),
    ('<a href="mailto:b@example.com">b@example.com</a> <a href=https://example.com/y></a>', 'b@example.com https://example.com/y'),
    ('a<br><br><br><br>b&nbsp;&nbsp;c &#8364;&#x20AC;', 'a\n\nb c €€'),
    ('<div>not closed <a href="x', 'not closed'),
])
def test_formatted_notes_become_words(text, words):
    assert words_of(text) == words


def test_reading_notes_is_quick():
    """Anybody can send an invitation with notes like these."""
    began = time.perf_counter()
    for part in ('<a href=x', '<a href=x>', '<a', '<b>&', '&#', '<!--', '<br><', '</a', '<a href="', '<![CDATA[', '<!'):
        words_of('<b>' + part * (8192 // len(part)))
    assert time.perf_counter() - began < 1


def test_there_and_back():
    g = PLAIN | {'summary': 'Dentist', 'description': 'x', 'location': 'Clinic', 'colorId': '11', 'transparency': 'transparent',
                 'reminders': {'useDefault': False, 'overrides': [{'method': 'popup', 'minutes': 60}, {'method': 'email', 'minutes': 5}, {'method': 'popup', 'minutes': 0}]},
                 'recurrence': ['EXDATE:20261226T043000Z', 'RRULE:FREQ=DAILY']}
    e = from_google(g, 'UTC')
    assert e == {'title': 'Dentist', 'notes': 'x', 'location': 'Clinic', 'color': 11, 'busy': False, 'reminders': [0, 60], 'cancelled': False,
                 'time': {'allDay': False, 'start': '2026-12-25T04:30:00Z', 'end': '2026-12-25T05:30:00Z', 'zone': 'Asia/Kolkata',
                          'rule': 'FREQ=DAILY', 'dates': ['EXDATE:20261226T043000Z']}}
    sent = to_google(e, ['title', 'time', 'reminders'], emails=info_of(g)['emails'])
    assert sent['start'] == {'dateTime': '2026-12-25T04:30:00Z', 'timeZone': 'Asia/Kolkata', 'date': None}
    assert sent['recurrence'] == ['RRULE:FREQ=DAILY', 'EXDATE:20261226T043000Z']
    assert [r['method'] for r in sent['reminders']['overrides']] == ['popup', 'popup', 'email']  # a mail that PA does not know stays
    assert from_google(PLAIN | sent, 'UTC')['time'] == e['time']


def test_only_web_addresses_are_let_in():
    info = info_of({'htmlLink': 'javascript:alert(1)', 'hangoutLink': 'https://meet.example.com/a',
                    'conferenceData': {'entryPoints': [{'entryPointType': 'video', 'uri': 'javascript:alert(2)'}]}})
    assert info == {'call': 'https://meet.example.com/a'}


def test_the_later_change_counts():
    base = from_google(PLAIN | {'summary': 'A', 'location': 'x'}, 'UTC')
    here, there = base | {'title': 'B', 'notes': 'mine'}, base | {'title': 'C', 'location': 'y'}
    assert merge(here, base, there, True) == base | {'title': 'B', 'notes': 'mine', 'location': 'y'}
    assert merge(here, base, there, False) == base | {'title': 'C', 'notes': 'mine', 'location': 'y'}
