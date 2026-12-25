"""Finds the link into a video call in what somebody wrote about an event."""

import re

#: Where people meet by video, and how the links into a call look there. Any other link may lead to a shop, a map or a help page.
_ROOMS = [
    r'meet\.google\.com/[a-z]{3,4}-', r'zoom\.(?:us|com)/(?:j|my|w|s)/', r'teams\.microsoft\.com/(?:l/meetup-join|meet)/', r'teams\.live\.com/meet/',
    r'webex\.com/(?:meet/|join/|[\w.-]+/j\.php)', r'gotomeeting\.com/join/', r'meet\.goto\.com/', r'whereby\.com/', r'meet\.jit\.si/',
    r'facetime\.apple\.com/join', r'call\.whatsapp\.com/',
]
_CALL = re.compile(rf'https://(?:[\w-]+\.)*(?:{"|".join(_ROOMS)})', re.I | re.A)
_REST = re.compile(r'''[^\s<>"'\ufeff]*''')


def call_in(*texts: str | None) -> str | None:
    for text in texts:
        if text and (found := _CALL.search(text)):
            return (found[0] + _REST.match(text, found.end())[0]).replace('&amp;', '&').rstrip(').,;:!?]')
    return None
