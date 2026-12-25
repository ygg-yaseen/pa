"""What other modules have on a day, such as a payment that is due. A connection module offers it for as long as it is on."""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import TypedDict
from weakref import WeakKeyDictionary

from base.db import Database

from .live import tell


class Entry(TypedDict):
    """Something on a day. `color` as in CSS. `path`: the page of PA about it. `done`: when it is settled, a word and a day."""
    key: str
    day: str
    title: str
    value: str
    text: str
    color: str
    done: dict[str, str] | None
    path: str


@dataclass(frozen=True)
class Offer:
    app: str  # the id of the app it comes from
    name: str  # and its name
    days: str  # what these entries are called, all together
    #: The entries from one day to another or, without a first day, whatever is still open until then.
    read: Callable[[Database, str | None, str], Awaitable[list[Entry]]]


_offers: WeakKeyDictionary[Database, dict[str, Offer]] = WeakKeyDictionary()


def offer(db: Database, it: Offer):
    _offers.setdefault(db, {})[it.app] = it
    changed(db)


def withdraw(db: Database, app: str):
    _offers.get(db, {}).pop(app, None)
    changed(db)


def changed(db: Database):
    """The entries of a module may be different now."""
    tell(db, meta=True, events=True)


def offers(db: Database) -> list[Offer]:
    return list(_offers.get(db, {}).values())


async def entries(db: Database, since: str | None, until: str) -> list[dict]:
    every = offers(db)
    found = await asyncio.gather(*(o.read(db, since, until) for o in every))
    return [entry | {'app': o.app} for o, list_ in zip(every, found, strict=True) for entry in list_]
