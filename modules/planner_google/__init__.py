"""Google Calendar in the Planner: whatever changes on one side changes on the other.

    client     talks to Google
    convert    an event as PA keeps it, and as Google writes it
    pull       brings what is in Google into PA
    push       sends what was changed in PA to Google
    sync       does both, again and again, for as long as the module is on

What it needs to know about calendars and events is kept in the Planner's own tables.
"""

from .routes import router, visitor
from .sync import start, stop

__all__ = ['router', 'start', 'stop', 'visitor']
