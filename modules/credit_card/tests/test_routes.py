"""Cards, statements, transactions and the dashboard."""

from urllib.parse import quote

import pytest

from tests.harness import words

CC = '/apps/credit-card'


@pytest.fixture(scope='module')
def cc(pa):
    assert pa.call('GET', f'{CC}/cards').status == 403
    pa.ok('POST', '/apps/credit-card/enable')
    return pa


def tx(**more):
    return {'date': '2026-03-05', 'merchant': 'CITY FUELS', 'category': 'Fuel', 'amount': 500, 'kind': 'debit'} | more


@pytest.fixture(scope='module')
def statement(cc):
    """A statement of February with a purchase, a refund, one row that is not counted, a payment and something small."""
    card = cc.ok('POST', f'{CC}/cards', {'name': 'Alpha', 'last4': '1234', 'billing_day': 31, 'due_day': 18})['id']
    id = cc.ok('POST', f'{CC}/statements', {'card_id': card, 'period': '2026-02'})['id']
    cc.ok('POST', f'{CC}/statements/{id}/transactions', [
        tx(), tx(kind='credit', amount=20), tx(merchant='BIG TV', amount=9000, counted=False),
        tx(merchant='PAYMENT RECEIVED', kind='payment', amount=77, category='Payment'), tx(merchant='UPI-City Fuels', amount=0.1)])
    return id


def test_an_app_that_is_off_keeps_its_addresses_shut(cc):
    cc.ok('POST', '/apps/credit-card/disable')
    r = cc.call('GET', f'{CC}/cards')
    assert (r.status, words(r)) == (403, 'Enable Credit Card in the App Store first')
    app = next(a for a in cc.ok('GET', '/me')['apps'] if a['id'] == 'credit-card')
    assert (app['enabled'], app['hasData']) == (False, True)
    cc.ok('POST', '/apps/credit-card/enable')
    assert cc.ok('GET', f'{CC}/cards') is not None


def test_cards_statements_payment_and_totals(cc, statement):
    def get():
        return cc.ok('GET', f'{CC}/statements/{statement}')

    def change(**what):
        return cc.call('PATCH', f'{CC}/statements/{statement}', what)
    assert words(cc.call('POST', f'{CC}/cards', {'name': 'alpha'})) == 'That already exists'
    r = cc.call('POST', f'{CC}/cards', {'name': 'X', 'last4': '4111111111111111'})
    assert (r.status, words(r)) == (400, 'Last 4 digits only')
    card = cc.ok('GET', f'{CC}/cards')[0]
    assert (card['color'], card['outstanding'], card['statements'], card['spent']) == (1, 480.1, 1, 480.1)
    assert cc.call('POST', f'{CC}/statements', {'card_id': card['id'], 'period': '2026-02'}).status == 409
    s = get()
    assert (s['amount'], s['status'], s['statement_date'], s['due_date'], s['period']) == (480.1, 'overdue', '2026-02-28', '2026-03-18', '2026-02')
    assert change(paid_on='2026-03-10').status == 200
    s = get()
    assert (s['status'], s['paid_on'], s['paid_amount']) == ('paid', '2026-03-10', 480.1)
    # editing one field leaves the others alone
    cc.ok('PATCH', f'{CC}/transactions/{s["transactions"][2]["id"]}', {'note': 'moved to EMI'})
    s = get()
    assert s['transactions'][2]['note'] == 'moved to EMI'
    assert s['transactions'][2]['counted'] is False
    assert s['paid_on'] == '2026-03-10'
    assert change(paid_on=None).status == 200
    assert get()['paid_amount'] is None


def test_what_is_wrong_is_refused(cc, statement):
    def said(method, path, body):
        r = cc.call(method, CC + path, body)
        return r.status, words(r)
    assert said('PATCH', f'/statements/{statement}', {}) == (400, 'Nothing to change')
    assert said('PATCH', f'/statements/{statement}', {'paid_on': '2026-02-31'}) == (400, 'Enter a valid date')
    assert said('PATCH', f'/statements/{statement}', {'card_id': 1})[0] == 400  # not something to change
    assert said('PATCH', '/statements/999999', {'notes': 'x'}) == (404, 'Not found')
    assert said('PATCH', '/statements/x', {'notes': 'x'}) == (404, 'Not found')
    assert said('PATCH', '/cards/1', {'name': None})[0] == 400
    assert said('POST', '/cards', {'name': '  '}) == (400, 'Give the card a name')
    assert said('POST', '/cards', {'name': 'X', 'credit_limit': -1}) == (400, 'Amount cannot be negative')
    assert said('POST', '/cards', {'name': 'X', 'credit_limit': '5'}) == (400, 'Enter an amount')
    assert said('POST', '/cards', {'name': 'X', 'id': 7})[0] == 400
    assert said('POST', f'/statements/{statement}/transactions', [])[0] == 400
    assert said('POST', f'/statements/{statement}/transactions', [tx(amount=None)]) == (400, 'Enter an amount')
    assert said('POST', '/statements', {'card_id': 1, 'period': '2026-13'}) == (400, 'Choose a month')
    assert said('POST', '/transactions/bulk', {'action': 'drop', 'ids': [1]})[0] == 400


def test_the_day_a_bill_is_due_follows_from_the_card_unless_it_was_entered(cc):
    def due(card, period, **body):
        card_id = cc.ok('POST', f'{CC}/cards', {'name': 'Due', **card})['id']
        id = cc.ok('POST', f'{CC}/statements', {'card_id': card_id, 'period': period})['id']
        cc.ok('PATCH', f'{CC}/statements/{id}', {'due_date': '', 'amount_override': 100} | body)  # as if it had come from a workbook
        s = cc.ok('GET', f'{CC}/statements/{id}')
        cc.ok('DELETE', f'{CC}/cards/{card_id}')
        return s['due_date'], s['due'], s['status']
    assert due({'billing_day': 21, 'due_day': 8}, '2098-12') == (None, '2099-01-08', 'unpaid')
    assert due({'billing_day': 5, 'due_day': 25}, '2098-12') == (None, '2098-12-25', 'unpaid')
    assert due({'billing_day': 10, 'due_day': 31}, '2098-02') == (None, '2098-02-28', 'unpaid')
    assert due({'due_day': 8}, '2020-02') == (None, '2020-02-08', 'overdue')
    assert due({'billing_day': 21}, '2020-02') == (None, None, 'unpaid')
    assert due({'billing_day': 21, 'due_day': 8}, '2020-12', due_date='2099-03-01') == ('2099-03-01', '2099-03-01', 'unpaid')
    assert due({'billing_day': 21, 'due_day': 8}, '2020-12', paid_on='2021-01-02') == (None, '2021-01-08', 'paid')


def test_search_groups_dashboard_and_export(cc, statement):
    def get(path):
        return cc.ok('GET', CC + path)
    assert get('/transactions?q=city fuels')['count'] == 3
    assert get('/transactions?q=%25')['count'] == 0
    assert get(f'/transactions?q={quote("' or 1=1 --")}')['count'] == 0
    found = get('/transactions?kind=debit&min=400&sort=amount&dir=asc&q=')
    assert [r['amount'] for r in found['rows']] == [500, 9000]
    assert (found['net'], found['debits'], found['rows'][0]['period']) == (500, 500, '2026-02')
    assert get('/transactions?from=2026-03')['count'] == 0
    assert cc.call('GET', f'{CC}/transactions?sort=id;drop').status == 400
    groups = get('/transactions/groups?by=merchant')
    assert next(g for g in groups if g['key'] == 'CITY FUELS')['count'] == 3
    d = get('/dashboard?from=2026-01&to=2026-12')
    assert (d['totals']['spent'], len(d['byCategory']), len(d['open'])) == (480.1, 1, 1)
    assert get('/meta')['range'] == {'first': '2026-02', 'last': '2026-02'}


def test_equal_sums_on_the_dashboard_come_by_name(cc):
    card = cc.ok('POST', f'{CC}/cards', {'name': 'Gamma'})['id']
    bill = cc.ok('POST', f'{CC}/statements', {'card_id': card, 'period': '2025-06'})['id']
    names = ['PEAR', 'FIG', 'APPLE', 'PLUM', 'DATE']
    cc.ok('POST', f'{CC}/statements/{bill}/transactions', [tx(date='2025-06-05', merchant=n, category=n, amount=10) for n in names])
    d = cc.ok('GET', f'{CC}/dashboard?card={card}')
    assert [m['merchant'] for m in d['merchants']] == [c['category'] for c in d['byCategory']] == sorted(names)
    cc.ok('DELETE', f'{CC}/cards/{card}')


def test_the_export_is_safe_to_open_in_a_spreadsheet(cc, statement):
    cc.ok('POST', f'{CC}/statements/{statement}/transactions', [tx(merchant='=HYPERLINK("x"),y', amount=1.5, time='10:05')])
    r = cc.call('GET', f'{CC}/transactions/export')
    assert r.headers['content-type'] == 'text/csv; charset=utf-8'
    lines = r.data.removeprefix('\ufeff').split('\r\n')
    assert lines[0].startswith('date,time,card,statement,merchant')
    assert '2026-03-05,,Alpha,2026-02,BIG TV,,Fuel,,9000,debit,false,,moved to EMI' in lines
    assert lines[-1] == '2026-03-05,10:05:00,Alpha,2026-02,"\'=HYPERLINK(""x""),y",,Fuel,,1.5,debit,true,,'


def test_several_at_once(cc, statement):
    ids = [t['id'] for t in cc.ok('GET', f'{CC}/transactions?size=500')['rows']]
    assert cc.ok('POST', f'{CC}/transactions/bulk', {'action': 'category', 'ids': ids[:2], 'category': 'Travel'}) == {'changed': 2}
    assert cc.ok('GET', f'{CC}/transactions?category=Travel')['count'] == 2
    assert cc.ok('POST', f'{CC}/transactions/bulk', {'action': 'delete', 'ids': ids}) == {'changed': len(ids)}
    assert cc.ok('GET', f'{CC}/transactions')['count'] == 0


def test_a_workbook_is_looked_at_first_and_never_imported_twice(cc):
    from .test_parse import datetime, workbook
    file = workbook(D1='Date', E1='Merchant', F1='Amount', D2='Gamma - 9876', D4='May', D5=datetime(2026, 5, 3), E5='BOOK SHOP', F5=250)
    look = cc.ok('POST', f'{CC}/import', file)
    assert look == [{'card': 'Gamma', 'last4': '9876', 'period': '2026-05', 'computed': 250, 'sheet_total': None, 'paid_on': None, 'paid_amount': None,
                     'count': 1, 'left_out': 0, 'exists': False}]
    assert 'Gamma' not in [c['name'] for c in cc.ok('GET', f'{CC}/cards')]
    cc.ok('POST', f'{CC}/import?commit=1', file)
    assert cc.ok('POST', f'{CC}/import?commit=1', file)[0]['exists']
    assert cc.ok('GET', f'{CC}/transactions?q=book')['count'] == 1
    assert cc.call('POST', f'{CC}/import', b'x' * (15 * 2**20 + 1)).status == 413


def test_new_rows_are_sorted_like_the_earlier_ones_of_the_same_shop(cc):
    from .test_parse import datetime, workbook

    def sorted_as(shop):
        return cc.ok('POST', f'{CC}/parse', {'text': f'01/04/2026\t{shop}\t5.00'})['rows'][0]['category']
    assert sorted_as('BLUE DOOR') == 'Other'
    card = cc.ok('POST', f'{CC}/cards', {'name': 'Delta'})['id']
    bill = cc.ok('POST', f'{CC}/statements', {'card_id': card, 'period': '2026-04'})['id']
    before = [('UPI-Blue Door', 'Gifts'), ('BLUE DOOR', 'Gifts'), ('BLUE DOOR', 'Travel'), ('RED KITE', 'Other')]  # once it was something else
    cc.ok('POST', f'{CC}/statements/{bill}/transactions', [tx(merchant=m, category=c) for m, c in before])
    assert sorted_as('EMI UPI-Blue Door') == 'Gifts'
    assert sorted_as('RED KITE\tDINING') == 'Dining'  # "Other" says nothing
    cc.ok('POST', f'{CC}/import?commit=1', workbook(D1='Date', E1='Merchant', F1='Amount', D2='Omega', D4='May', D5=datetime(2026, 5, 3), E5='Blue Door', F5=250))
    assert [r['category'] for r in cc.ok('GET', f'{CC}/transactions?from=2026-05&q=blue')['rows']] == ['Gifts']
    for c in cc.ok('GET', f'{CC}/cards'):
        if c['name'] in ('Delta', 'Omega'):
            cc.ok('DELETE', f'{CC}/cards/{c["id"]}')


def test_pasted_text_with_characters_the_database_cannot_hold(cc):
    r = cc.call('POST', f'{CC}/parse', b'{"text": "01/04/2026\\tSHOP \\ud83d\\u0000A\\t5.00"}', headers={'x-pa': '1', 'content-type': 'application/json'})
    assert r.data['rows'][0]['merchant'] == 'SHOP \ufffdA'
