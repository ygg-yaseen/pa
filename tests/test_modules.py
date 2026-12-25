"""Which modules there are, and which of them are on."""

import pytest

from base.modules import at_work, find, modules, needed_by

LINK = "{'name': 'Bills in the diary', 'depends': ['money', 'diary'], 'auto_install': True}"


@pytest.fixture
def folder(tmp_path):
    def make(**manifests):
        for name, text in manifests.items():
            (tmp_path / name).mkdir(exist_ok=True)
            (tmp_path / name / '__manifest__.py').write_text(text)
        # installable False: these have no code to load
        return [m.id for m in find(tmp_path)]
    make.path = tmp_path
    return make


def app(name, **more):
    return repr({'name': name, 'application': True, 'installable': False} | more)


def test_a_module_comes_after_the_ones_it_depends_on(folder):
    assert folder(a_link=LINK.replace("'auto_install'", "'installable': False, 'auto_install'"), money=app('Money', sequence=2), diary=app('Diary', sequence=1)) == ['diary', 'money', 'a-link']


@pytest.mark.parametrize(('manifest', 'said'), [
    ("{'name': 'X', 'depend': []}", 'unknown depend'),
    ("{'name': 'X', 'installable': False, 'depends': ['nowhere']}", 'x depends on nowhere'),
    ("{'name': 'X', 'installable': False, 'depends': ['x']}", 'in a circle'),
    ("__import__('os').system('true')", 'malformed'),  # a manifest is read, never run
])
def test_a_manifest_that_is_wrong_says_so(folder, manifest, said):
    with pytest.raises(ValueError, match=said):
        folder(x=manifest)


class Fake:
    def __init__(self, id, depends=(), auto=False, installable=True):
        self.id, self.depends, self.auto_install, self.installable = id, depends, auto, installable


DIARY, MONEY, SOON = Fake('diary'), Fake('money'), Fake('soon', installable=False)
BILLS = Fake('diary-money', ['diary', 'money'], auto=True)
REPORT = Fake('report', ['money'])
ALL = [DIARY, MONEY, SOON, BILLS, REPORT]


@pytest.mark.parametrize(('chosen', 'on'), [
    ({}, []),
    ({'diary': True}, ['diary']),
    ({'diary': True, 'money': True}, ['diary', 'money', 'diary-money']),  # a connection turns on by itself
    ({'diary': True, 'money': True, 'diary-money': False}, ['diary', 'money']),  # unless somebody turned it off
    ({'diary': True, 'money': False, 'diary-money': True}, ['diary']),  # and not without what it connects
    ({'soon': True, 'report': True}, []),
    ({'money': True, 'report': True}, ['money', 'report']),
])
def test_what_is_on(chosen, on):
    assert [m.id for m in at_work(ALL, chosen)] == on


def test_turning_something_on_turns_on_what_it_needs():
    assert [m.id for m in needed_by(ALL, REPORT)] == ['money', 'report']
    assert [m.id for m in needed_by(ALL, BILLS)] == ['diary', 'money', 'diary-money']


def test_the_modules_of_pa():
    """The ids are in people's databases, so they never change."""
    assert {'finance', 'wishlist'} <= {m.id for m in modules}
    assert all(m.name and m.summary for m in modules)
    assert all(m.application or m.depends for m in modules)
