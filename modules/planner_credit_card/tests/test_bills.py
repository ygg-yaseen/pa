"""Card payments as the Planner shows them, and names them ahead."""

import json

import httpx
import pytest

from modules.credit_card.money import rupees
from modules.planner.reminders import reminders
from modules.planner.zone import moment

P, C = '/apps/planner', '/apps/credit-card'


@pytest.mark.parametrize(('amount', 'text'), [
    (0, '₹0.00'), (None, '₹0.00'), (75, '₹75.00'), (999.999, '₹1,000.00'), (1200, '₹1,200.00'), (123456.5, '₹1,23,456.50'),
    (12345678.9, '₹1,23,45,678.90'), (100000, '₹1,00,000.00'), (-1234.5, '-₹1,234.50'),
])
def test_amounts(amount, text):
    assert rupees(amount) == text


@pytest.fixture(scope='module')
def bills(pa):
    """Five bills of two cards, by a short name."""
    pa.ok('POST', '/apps/planner/enable')
    pa.ok('POST', '/apps/credit-card/enable')
    alpha = pa.ok('POST', f'{C}/cards', {'name': 'Alpha', 'color': 2, 'billing_day': 21, 'due_day': 8})['id']
    beta = pa.ok('POST', f'{C}/cards', {'name': 'Beta', 'color': 2})['id']
    ids = {}
    for name, card, period, body in [
        ('oct', alpha, '2098-10', {'amount_override': 1200, 'paid_on': '2098-11-05'}), ('nov', alpha, '2098-11', {'amount_override': 0}),
        ('dec', alpha, '2098-12', {'amount_override': 123456.5}), ('undated', beta, '2098-12', {'amount_override': 50}),
        ('dated', beta, '2098-11', {'amount_override': 75, 'due_date': '2098-12-20'}),
    ]:
        ids[name] = pa.ok('POST', f'{C}/statements', {'card_id': card, 'period': period})['id']
        pa.ok('PATCH', f'{C}/statements/{ids[name]}', body)
    return ids


@pytest.fixture
def days(pa, bills):
    def ask(query):
        return [(d['day'], d['title'], d['value'], d['done'] and d['done']['day']) for d in pa.ok('GET', f'{P}/days?{query}')]
    return ask


def test_card_payments_stand_on_the_day_they_are_due(pa, bills, days):
    assert days('from=2098-11-01&to=2099-01-31') == [
        ('2098-11-08', 'Alpha bill', '₹1,200.00', '2098-11-05'), ('2098-12-20', 'Beta bill', '₹75.00', None), ('2099-01-08', 'Alpha bill', '₹1,23,456.50', None)]
    assert days('from=2098-12-01&to=2098-12-31') == [('2098-12-20', 'Beta bill', '₹75.00', None)]
    # without a first day: whatever is still open
    assert [d[1] for d in days('to=2099-01-07')] == ['Beta bill']
    assert [d[1] for d in days('to=2099-01-08')] == ['Beta bill', 'Alpha bill']
    first = pa.ok('GET', f'{P}/days?to=2099-01-07')[0]
    assert (first['app'], first['text'], first['path'], first['color']) == (
        'credit-card', 'Statement of November 2098', f'/credit-card/statements/{bills["dated"]}', 'var(--card-2)')
    assert pa.call('GET', f'{P}/days').status == 400


def test_a_payment_that_is_still_open_is_named_ahead_and_on_the_day(pa, bills):
    def said():
        found = pa.run(reminders(pa.db, 'Asia/Kolkata', moment('2098-12-15T08:00:00+05:30')))
        return [(r['at'][:16], r['title'], r['text'].replace('\xa0', ' '), r['path']) for r in found]
    beta, alpha = f'/credit-card/statements/{bills["dated"]}', f'/credit-card/statements/{bills["dec"]}'
    assert said() == [
        ('2098-12-19T03:30', 'Beta bill', '₹75.00 · due tomorrow', beta), ('2098-12-20T03:30', 'Beta bill', '₹75.00 · due today', beta),
        ('2099-01-07T03:30', 'Alpha bill', '₹1,23,456.50 · due tomorrow', alpha), ('2099-01-08T03:30', 'Alpha bill', '₹1,23,456.50 · due today', alpha)]
    pa.ok('PATCH', f'{P}/settings', {'app_reminder': 3, 'task_reminder': '07:15'})
    assert said()[:2] == [('2098-12-17T01:45', 'Beta bill', '₹75.00 · due Sat, 20 Dec', beta), ('2098-12-20T01:45', 'Beta bill', '₹75.00 · due today', beta)]
    pa.ok('PATCH', f'{P}/settings', {'app_reminder': 0, 'task_reminder': None})
    assert [r[0] for r in said()] == ['2098-12-20T03:30', '2099-01-08T03:30']
    pa.ok('PATCH', f'{P}/settings', {'app_reminder': None})
    assert said() == []
    pa.ok('PATCH', f'{P}/settings', {'app_reminder': 1, 'task_reminder': '09:00'})


def test_the_planner_hears_of_changes_in_the_other_app_and_only_shows_apps_that_are_on(pa, bills, days):
    with httpx.stream('GET', f'{pa.origin}/api{P}/stream', headers={'cookie': pa.cookie}, timeout=10) as window:
        lines = (json.loads(line[5:]) for line in window.iter_lines() if line.startswith('data:'))
        pa.ok('PATCH', f'{C}/statements/{bills["dated"]}', {'paid_on': '2098-12-01'})
        assert next(lines) == {'meta': True, 'events': True}
        assert days('from=2098-12-01&to=2098-12-31') == [('2098-12-20', 'Beta bill', '₹75.00', '2098-12-01')]
        assert pa.ok('GET', f'{P}/meta')['others'] == [{'id': 'credit-card', 'name': 'Credit Card', 'days': 'Card payments'}]

        pa.ok('POST', '/apps/credit-card/disable')
        assert next(lines) == {'meta': True, 'events': True}
        assert pa.ok('GET', f'{P}/meta')['others'] == []
        assert days('from=2098-01-01&to=2099-12-31') == []
        pa.ok('POST', '/apps/credit-card/enable')
        assert next(lines) == {'meta': True, 'events': True}
        assert len(days('from=2098-01-01&to=2099-12-31')) == 3

        # The connection can be turned off on its own: both apps go on.
        pa.ok('POST', '/apps/planner-credit-card/disable')
        assert days('from=2098-01-01&to=2099-12-31') == []
        assert pa.ok('GET', f'{C}/cards')
        pa.ok('POST', '/apps/planner-credit-card/enable')
        assert len(days('from=2098-01-01&to=2099-12-31')) == 3
