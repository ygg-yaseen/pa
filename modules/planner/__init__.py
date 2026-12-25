"""Planner: calendars, tasks, habits and notes.

Other modules build on it:
    offers.offer(db, ...)       puts something of theirs on the calendar and into the reminders, such as a bill
    live.tell(db, ...)          every open window loads again what has changed
    live.listen(db, ...)        hears of every change
"""

from .routes import router
from .schema import migrations

__all__ = ['migrations', 'router']
