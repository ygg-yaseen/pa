"""Finds PA's modules: every folder in modules/ that has a __manifest__.py.

A manifest says what the module is:

    name, summary, features   what the App Store shows
    depends                   the modules it needs, by the names of their folders
    application               True: an app of its own. False: it adds something to the modules it depends on
    auto_install              True: turns on by itself as soon as everything it depends on is on
    installable               False: only announced in the App Store, there is no code yet
    sequence                  its place in the App Store

The module's __init__.py says what it does. All of these are optional:

    router                    its addresses, below /api/apps/<id>
    migrations                its tables: a list of SQL steps that only ever grows
    start(db), stop(db)       work that goes on for as long as the module is on
    changed(db, id)           something was changed through one of the modules it depends on: the one with this id
    visitor(request)          answers somebody who is not signed in, or returns None

Its screens are in web/. A module's id is the name of its folder with dashes: credit_card is credit-card.
"""

import ast
from dataclasses import dataclass
from functools import cached_property
from importlib import import_module
from pathlib import Path
from types import ModuleType

from .config import ROOT

FOLDER = ROOT / 'modules'
DEFAULTS = {'name': '', 'summary': '', 'features': [], 'depends': [], 'application': False, 'auto_install': False, 'installable': True, 'sequence': 100}


async def _nothing(*_):
    return None


@dataclass(frozen=True, eq=False)
class Module:
    id: str
    name: str
    summary: str
    features: list[str]
    depends: list[str]
    application: bool
    auto_install: bool
    installable: bool
    sequence: int

    @cached_property
    def code(self) -> ModuleType | None:
        """Its Python package, loaded when it is first needed."""
        return import_module(f'modules.{self.id.replace("-", "_")}') if self.installable else None

    @property
    def router(self):
        return getattr(self.code, 'router', None)

    @property
    def migrations(self) -> list[str]:
        return getattr(self.code, 'migrations', [])

    def hook(self, name: str):
        """`start`, `stop`, `changed` or `visitor`. It does nothing if the module has none."""
        return getattr(self.code, name, _nothing)


def _id(folder: str) -> str:
    return folder.replace('_', '-')


def _read(manifest: Path) -> Module:
    folder = manifest.parent.name
    given = ast.literal_eval(manifest.read_text(encoding='utf-8'))  # a manifest is data: nothing in it is run
    if unknown := given.keys() - DEFAULTS.keys():
        raise ValueError(f'{manifest}: unknown {", ".join(sorted(unknown))}')
    is_ = DEFAULTS | given
    return Module(id=_id(folder), **is_ | {'depends': [_id(d) for d in is_['depends']]})


def find(folder: Path = FOLDER) -> list[Module]:
    """All modules, each after the ones it depends on."""
    left = sorted((_read(m) for m in folder.glob('*/__manifest__.py')), key=lambda m: (m.sequence, m.name))
    found: dict[str, Module] = {}
    while left:
        ready = next((m for m in left if all(d in found for d in m.depends)), None)
        if ready is None:
            raise ValueError('Missing, or in a circle: ' + '; '.join(f'{m.id} depends on {", ".join(m.depends)}' for m in left))
        left.remove(ready)
        found[ready.id] = ready
    return list(found.values())


def at_work(modules: list[Module], chosen: dict[str, bool]) -> list[Module]:
    """The modules that are on. `chosen`: what somebody turned on or off."""
    on: dict[str, Module] = {}
    for m in modules:
        if m.installable and chosen.get(m.id, m.auto_install) and all(d in on for d in m.depends):
            on[m.id] = m
    return list(on.values())


def needed_by(modules: list[Module], module: Module) -> list[Module]:
    """What has to be on for a module to work, and the module itself."""
    ids = {module.id}
    for m in reversed(modules):
        if m.id in ids:
            ids.update(m.depends)
    return [m for m in modules if m.id in ids]


modules = find()
