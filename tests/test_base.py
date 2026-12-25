"""Databases, signing in, and what keeps others out."""

import asyncio
import os
import socket
import subprocess
import sys

import psycopg
import pytest
from psycopg.conninfo import make_conninfo

from base.config import config
from base.db import Database, ending, names
from base.store import close_database, open_database

from .harness import MASTER, PASSWORD, words

NOBODY = f'pa_session={"a" * 64}'


@pytest.fixture(scope='module')
def people(fresh):
    """Two people with a database each."""
    def sign_up(**who):
        return fresh.call('POST', '/databases', {'master': MASTER, 'name': 'alice', 'login': 'alice', 'password': PASSWORD} | who, cookie='')
    assert sign_up().status == 409  # no master password yet
    assert fresh.call('POST', '/setup', {'master': MASTER}).status == 200
    assert fresh.call('POST', '/setup', {'master': 'another-master'}).status == 409
    assert sign_up(master='wrong').status == 401
    alice = sign_up()
    assert alice.status == 201
    assert sign_up(login='eve').status == 409
    bob = sign_up(name='bob', login='bob', password='bob-password-1')
    return {'alice': alice.cookie, 'bob': bob.cookie}


def test_tests_cannot_get_at_the_real_databases():
    env = {k: v for k, v in os.environ.items() if k != 'PA_CONTROL_DB'}
    r = subprocess.run([sys.executable, '-c', 'import base.config'], env=env | {'PYTEST_VERSION': '1'}, capture_output=True, text=True)
    assert r.returncode != 0
    assert 'Tests must not touch the real databases' in r.stderr


def test_starting_many_times_at_once(fresh):
    start = 'import asyncio; from base.db import init_control; asyncio.run(init_control())'
    env = os.environ | {'PA_CONTROL_DB': f'{fresh.own}not_there_yet'}
    many = [subprocess.Popen([sys.executable, '-c', start], env=env, stderr=subprocess.PIPE, text=True) for _ in range(6)]
    assert [p.communicate()[1] for p in many] == [''] * 6


def test_it_ends_with_the_mac_app():
    """Even while PostgreSQL does not answer, as when Postgres.app asks on the screen whether PA may connect."""
    with socket.create_server(('127.0.0.1', 0)) as silent:
        silent.settimeout(10)
        env = os.environ | {'PA_ADMIN_URL': f'postgres://nobody@127.0.0.1:{silent.getsockname()[1]}/postgres', 'PA_EXIT_WITH_PARENT': '1'}
        with subprocess.Popen([sys.executable, '-m', 'base'], env=env, stdin=subprocess.PIPE) as pa, silent.accept()[0]:
            pa.stdin.close()
            assert pa.wait(8) == 0


def test_no_new_connection_once_the_mac_app_is_gone():
    async def ask():
        db = Database(config.admin_url)
        assert await db.value('select 1') == 1
        ending.set()
        try:
            assert await db.value('select 2') == 2  # the one it has goes on
            with pytest.raises(psycopg.OperationalError, match='PA is ending'):
                await asyncio.gather(db.value('select 3'), db.value('select 4'))
        finally:
            ending.clear()
            await db.close()
    asyncio.run(ask())


def test_every_database_belongs_to_one_person(fresh, people):
    # each database refuses the role of the other
    with psycopg.connect(config.admin_url) as c:
        (alice, a), (bob, _) = names('alice'), names('bob')
        assert c.execute("select has_database_privilege(%s,%s,'connect'), has_database_privilege(%s,%s,'connect')", (a, alice, a, bob)).fetchone() == (True, False)
    with pytest.raises(psycopg.OperationalError):
        psycopg.connect(make_conninfo(config.admin_url, dbname=config.control_db, user=a, password='whatever'))
    # bob's login does not open alice's database
    assert fresh.call('POST', '/login', {'database': 'alice', 'login': 'bob', 'password': 'bob-password-1'}).status == 401
    assert fresh.call('GET', '/me', cookie=people['bob']).data['database'] == 'bob'


def test_requests_without_a_session_or_the_app_header_are_refused(fresh, people):
    assert fresh.call('GET', '/me', cookie='').status == 401
    assert fresh.call('GET', '/me', cookie=NOBODY).status == 401
    r = fresh.call('POST', '/logout', {}, people['alice'], headers={})
    assert (r.status, words(r)) == (403, 'Request blocked')
    assert fresh.call('GET', '/me', cookie=people['alice']).status == 200


def test_apps_that_are_not_there_cannot_be_turned_on(fresh, people):
    apps = fresh.call('GET', '/me', cookie=people['alice']).data['apps']
    assert not any(a['enabled'] for a in apps)
    assert {'finance', 'wishlist'} <= {a['id'] for a in apps if not a['available']}
    for name in ('todo', 'finance'):
        assert fresh.call('POST', f'/apps/{name}/enable', {}, people['alice']).status == 404


def test_what_is_sent_is_checked(fresh):
    def said(path, body, **headers):
        r = fresh.call('POST', path, body, cookie='', headers={'x-pa': '1'} | headers)
        return r.status, words(r)
    new = {'master': MASTER, 'name': 'carol', 'login': 'carol', 'password': PASSWORD}
    assert said('/databases', new | {'password': 'short'}) == (400, 'Password must be at least 10 characters')
    assert said('/databases', new | {'login': ' c '}) == (400, 'Login is too short')
    assert said('/databases', new | {'name': 'carol; drop'})[1].startswith('Database name: 2-30 characters')
    assert said('/databases', new | {'name': '../etc'})[0] == 400
    assert said('/databases/list', {}) == (400, 'master: Field required')
    assert said('/databases/list', {'master': 5})[0] == 400
    for broken in (b'{"master":', b'{"master": NaN}', b'[' * 100_000, b'\xff\xfe'):
        assert said('/databases/list', broken, **{'content-type': 'application/json'})[0] == 400
    assert said('/login', {'database': 'x' * 61, 'login': 'x', 'password': 'x'})[0] == 400


def test_too_much_is_refused_before_it_is_read(fresh):
    r = fresh.call('POST', '/databases/list', {'master': 'x' * 3 * 2**20}, cookie='')
    assert (r.status, words(r)) == (413, 'That is more than 2 MB')


def test_sign_in_can_be_turned_off_for_one_database_on_this_computer_only(fresh, people):
    alice, bob = people['alice'], people['bob']

    def me(**headers):
        return fresh.call('GET', '/me', cookie='', headers={k.replace('_', '-'): v for k, v in headers.items()}).status

    def switch(required, password=PASSWORD, cookie=''):
        return fresh.call('POST', '/sign-in', {'required': required, 'password': password}, cookie)
    assert fresh.call('GET', '/me', cookie=alice).data['signIn'] is True
    assert switch(False).status == 401  # not signed in
    assert switch(False, 'wrong', alice).status == 401
    assert me() == 401

    assert switch(False, cookie=alice).status == 200
    fresh.run(close_database('alice'))  # as after a restart: nobody has given a password yet
    it = fresh.call('GET', '/me', cookie='')
    assert (it.status, it.data['database'], it.data['login'], it.data['signIn']) == (200, 'alice', 'alice', False)
    assert fresh.call('GET', '/me', cookie=bob).data['database'] == 'bob'  # signing in still opens your own
    assert fresh.call('GET', '/me', cookie=NOBODY).data['database'] == 'alice'
    assert me(sec_fetch_site='same-origin') == 200
    assert me(sec_fetch_site='cross-site') == 401
    assert me(sec_fetch_site='same-site') == 401
    for passed_on in ('x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'via'):
        assert me(**{passed_on: '203.0.113.9'}) == 401
    config.allowed_hosts.append('pa.test')
    assert me(host='pa.test') == 401
    config.allowed_hosts.pop()
    assert me(host='pa.test') == 403

    # PA's own connection is used, but only with the rights of the database's role
    async def who():
        return await (await open_database('alice', None)).db.one('select current_user as who, session_user as via')
    row = fresh.run(who())
    assert row['who'] == names('alice')[1] != row['via']

    assert switch(True, 'wrong').status == 401
    on = switch(True)
    assert on.status == 200
    assert me() == 401
    assert fresh.call('GET', '/me', cookie=on.cookie).data['signIn'] is True  # whoever turned it on stays in


def test_password_change_sign_out_lockout_and_delete(fresh, people):
    alice, bob = people['alice'], people['bob']

    def log_in(password, login='alice'):
        return fresh.call('POST', '/login', {'database': 'alice', 'login': login, 'password': password}, cookie='')
    assert fresh.call('POST', '/password', {'current': 'nope', 'next': 'new-password-1'}, alice).status == 401
    second = log_in(PASSWORD, 'Alice').cookie
    assert fresh.call('GET', '/me', cookie=second).status == 200
    assert fresh.call('POST', '/password', {'current': PASSWORD, 'next': 'new-password-1'}, alice).status == 200
    assert fresh.call('GET', '/me', cookie=second).status == 401
    assert log_in(PASSWORD).status == 401
    fresh.call('POST', '/logout', {}, alice)
    assert fresh.call('GET', '/me', cookie=alice).status == 401

    def delete(password):
        return fresh.call('POST', '/databases/delete', {'master': MASTER, 'name': 'bob', 'password': password}, cookie='')
    assert delete('wrong').status == 401
    assert delete('bob-password-1').status == 200
    assert fresh.call('GET', '/me', cookie=bob).status == 401
    for _ in range(5):
        log_in('bad')
    assert log_in('new-password-1').status == 429
    listed = fresh.call('POST', '/databases/list', {'master': MASTER}, cookie='').data
    assert [(d['name'], d['login'], d['created_at'][-1]) for d in listed] == [('alice', 'alice', 'Z')]
