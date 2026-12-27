"""Reading pasted rows and workbooks."""

import re
import time
import zipfile
from datetime import datetime
from io import BytesIO

import pytest
from openpyxl import Workbook

from base.web import Problem

from ..categories import Shops, categorize
from ..parse import parse_date, parse_row, parse_text, total
from ..workbook import parse_workbook


def test_dates_day_first_month_names_impossible_ones_rejected():
    assert parse_date('05/03/2026') == '2026-03-05'
    assert parse_date('5-Mar-26') == '2026-03-05'
    assert parse_date('2026-03-05') == '2026-03-05'
    assert parse_date('31/02/2026') is None
    assert parse_date('12345') is None


def test_rows_are_read_whatever_the_column_order():
    a, _ = parse_row(['01/02/2026', 'ACME CAFE, KOCHI', 'RESTAURANTS', 1250.5, 'Dr'])
    assert (a.merchant, a.location, a.category, a.amount, a.kind) == ('ACME CAFE', 'KOCHI', 'Dining', 1250.5, 'debit')
    b, _ = parse_row(['01/02/2026', 'BPPY CC PAYMENT X1', '012345678901', '1,23,456.00', 'Credit'])
    assert (b.amount, b.kind, b.reference) == (123456, 'payment', '012345678901')
    c, _ = parse_row(['01/02/2026', 'FUEL SURCHARGE WAIVER', '-', -20, 'Credit'])
    assert (c.amount, c.kind) == (20, 'credit')
    assert parse_row(['01/02/2026', 'Thing', '₹ 1,234.50 Cr'])[0].kind == 'credit'
    assert parse_row(['01/02/2026', 'Thing', '₹\u00a01,234.50 Cr'])[0].amount == 1234.5
    assert parse_row(['Date', 'Merchant', 'Amount']) is None


def test_a_shop_is_sorted_as_it_was_before():
    shops = Shops({'BLUE DOOR (CONVERTED TO EMI)': 'Gifts', 'GREEN FOODS PVT LTD': 'Groceries', 'KITE': 'Health', 'BIG': 'Travel',
                   'BANK EMI (PRINCIPAL)': 'EMI', 'BANK EMI (FEE)': 'Fees & interest', 'PAYMENT RECEIVED': 'Gifts'})

    def category(merchant, bank=None, kind='debit'):
        return categorize(merchant, bank, kind, shops)
    assert category('EMI UPI-Kite') == category('kite', 'DINING') == 'Health'
    assert category('GREEN FOODS PVT LTD') == 'Groceries'  # although the name sounds like something to eat
    assert (category('Bank EMI (Principal)'), category('Bank EMI (Fee)')) == ('EMI', 'Fees & interest')
    # a name that was cut short, or that says more than before
    assert category('Blue Door') == 'Gifts'
    assert category('UPI-KITE KOCHI', 'DINING') == 'Health'
    # not surely the same shop: its own name comes first
    assert category('GREEN FOODS KOCHI') == 'Dining'
    assert category('KITE HOTEL') == 'Travel'
    assert [category(m) for m in ('BLUE DOORWAY', 'KITES', 'BIG ONE', 'RED KITE')] == ['Other'] * 4
    assert category('BLUE DOORWAY', 'DINING') == 'Dining'
    assert category('PAYMENT RECEIVED', kind='payment') == 'Payment'


def test_a_purchase_moved_to_emi_is_left_out_with_the_credit_that_cancels_it():
    rows, skipped = parse_text('Date\tDetails\tAmount\tType\n01/04/2026\tPHONE SHOP\t7,500.00\tDebit\n'
                               '02/04/2026\tTRANSACTION CONVERSION INTO EMI\t7500\tCredit\n03/04/2026\tTEA\t10\tDebit')
    assert len(skipped) == 1
    assert total(rows) == 10
    assert [r.counted for r in rows] == [False, False, True]


def test_two_credits_can_cancel_one_purchase():
    rows, _ = parse_text('01/04/2026,PHONE,9000.00,Dr\n02/04/2026,OFFUS EMI A,4000.00,Cr\n02/04/2026,EMI B,5000.00,Cr\n02/04/2026,EMI C,4000.00,Cr')
    assert [r.counted for r in rows] == [False, False, False, True]


def test_an_ordinary_refund_stays_counted():
    rows, _ = parse_text('01/04/2026,SHOP,500.00,Dr\n02/04/2026,SHOP,500.00,Cr\n03/04/2026,"SHOP, TWO",70.00,Dr')
    assert total(rows) == 70
    assert all(r.counted for r in rows)


def workbook(results: dict[str, float] = {}, **cells) -> bytes:
    """An .xlsx file. `results`: what Excel worked out for formulas, which openpyxl cannot write by itself."""
    book = Workbook()
    book.active.title = 'Credit Card'
    for at, value in cells.items():
        book.active[at] = value
    raw = BytesIO()
    book.save(raw)
    out = BytesIO()
    with zipfile.ZipFile(raw) as old, zipfile.ZipFile(out, 'w') as new:
        for part in old.infolist():
            text = old.read(part)
            if part.filename == 'xl/worksheets/sheet1.xml':
                for formula, result in results.items():
                    text, n = re.subn(rf'<f>{re.escape(formula)}</f><v\s*/?>(</v>)?', f'<f>{formula}</f><v>{result}</v>', text.decode())
                    assert n == 1
                    text = text.encode()
            new.writestr(part, text)
    return out.getvalue()


def test_a_workbook_months_years_totals_and_payments():
    out = parse_workbook(workbook(
        {'SUM(F5)': 100},
        D1='Date', E1='Merchant', F1='Amount', G1='Type', H1='Total', J1='Date', K1='Description', L1='Amount', M1='Type', N1='Total',
        D2='Alpha', J2='Beta - 1234', D4='January',
        C5='gift', D5=datetime(2025, 12, 20), E5='BOOK SHOP', F5=100, G5='Dr', J5=datetime(2026, 1, 3), K5='CITY FUELS', L5=500, M5='Debit',
        D6=datetime(2025, 12, 21), E6='TV SHOP', F6=900, G6='Dr', H6='=SUM(F5)',
        D8='February', D9=datetime(2026, 1, 25), E9='BBPS PAYMENT RECEIVED', F9=100, G9='Cr'))
    assert [(s.card, s.last4, s.period, s.computed, s.paid_on) for s in out] == [
        ('Alpha', None, '2026-01-01', 100, '2026-01-25'), ('Beta', '1234', '2026-01-01', 500, None), ('Alpha', None, '2026-02-01', 0, None)]
    assert out[0].rows[0].note == 'gift'
    assert not out[0].rows[1].counted
    assert out[0].sheet_total == 100


def test_files_that_are_something_else():
    bomb = BytesIO()
    with zipfile.ZipFile(bomb, 'w', zipfile.ZIP_DEFLATED) as z:
        for n in range(4):
            z.writestr(f'xl/{n}.xml', bytes(100 * 2**20))
    for data, said in ((b'not a workbook', 'not a readable'), (bomb.getvalue(), 'too large once unpacked'), (workbook()[:500], 'not a readable'), (workbook(A1='x'), 'Could not find any cards')):
        with pytest.raises(Problem) as e:
            parse_workbook(data)
        assert said in e.value.detail


@pytest.mark.parametrize('cell', ['+' + ' ' * 490_000 + 'x', 'emi ' * 120_000, 'A,' * 240_000, '1,111' * 90_000])
def test_text_made_to_be_slow_is_not(cell):
    since = time.monotonic()
    parse_text(f'25/12/2026\tSHOP\t{cell}\t5.00')
    formula = f'SUM({",".join(["A1:ZZ99999"] * 700)},A{"9" * 5000})'
    parse_workbook(workbook({formula: 5}, A1='Date', B1='Merchant', C1='Amount', A2='a' + ' ' * 30_000 + 'b', A4='May', A5=datetime(2026, 5, 3), B5=cell[:32_000].strip('+'), C5=5, D5=f'={formula}'))
    assert time.monotonic() - since < 5


def test_a_workbook_cannot_bring_in_a_file_of_this_computer(tmp_path):
    secret = tmp_path / 'secret.txt'
    secret.write_text('SECRET')
    bad = BytesIO()
    with zipfile.ZipFile(BytesIO(workbook(A1='Date', B1='Merchant', C1='Amount', A2='Alpha', A4='May', A5=datetime(2026, 5, 3), B5='SHOP', C5=5))) as good, zipfile.ZipFile(bad, 'w') as z:
        for part in good.infolist():
            text = good.read(part).decode()
            if part.filename == 'xl/sharedStrings.xml':
                assert 'SHOP' in text
                text = f'<!DOCTYPE s [<!ENTITY x SYSTEM "{secret.as_uri()}">]>' + text.replace('SHOP', 'a&x;b').split('?>', 1)[-1]
            z.writestr(part.filename, text)
    try:
        assert 'SECRET' not in str(parse_workbook(bad.getvalue()))
    except Problem as e:
        assert 'not a readable' in e.detail
