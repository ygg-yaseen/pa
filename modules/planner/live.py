"""Tells every open window of a database, and the modules that build on the Planner, that something changed."""

from collections.abc import Callable
from weakref import WeakKeyDictionary

from base.db import Database

#: meta: calendars, lists or settings. events: events or tasks. habits, notes. google: how far the sync is.
#: by: who changed it, unless it was somebody here.
type News = dict[str, bool | str]

_listeners: WeakKeyDictionary[Database, list[Callable[[News], None]]] = WeakKeyDictionary()


def listen(db: Database, hear: Callable[[News], None]) -> Callable[[], None]:
    """Returns what ends it."""
    every = _listeners.setdefault(db, [])
    every.append(hear)
    return lambda: every.remove(hear) if hear in every else None


def tell(db: Database, **news: bool | str):
    for hear in list(_listeners.get(db, ())):
        hear(news)
