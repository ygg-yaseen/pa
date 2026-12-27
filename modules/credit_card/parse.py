"""Reads the rows of a statement, whatever order the bank puts its columns in."""

import math
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time

from .categories import NO_SHOPS, Shops, categorize, is_bank_category

type Cell = str | int | float | datetime | time | None
#: No bank writes more into a cell. The patterns below would take very long for a text that was made to be slow.
LONGEST = 500

MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']


@dataclass
class Row:
    date: str
    time: str | None
    merchant: str
    location: str | None
    category: str
    bank_category: str | None
    amount: float
    kind: str  # debit, credit or payment
    counted: bool
    reference: str | None
    note: str | None


def cents(amount: float) -> int:
    return math.floor(amount * 100 + 0.5)


def _day(year: int, month: int, day: int) -> str | None:
    year += 2000 if year < 100 else 0
    try:
        return date(year, month, day).isoformat() if 1990 <= year < 2100 else None
    except ValueError:
        return None


def parse_date(cell: Cell) -> str | None:
    """Indian order (day first) for dates in numbers."""
    if isinstance(cell, datetime):
        return cell.date().isoformat() if cell.year >= 1990 else None
    if not isinstance(cell, str):
        return None
    text = cell.strip()
    if m := re.fullmatch(r'(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?', text):
        return _day(*map(int, m.groups()))
    if m := re.fullmatch(r'(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:[ ,|].*)?', text):
        return _day(int(m[3]), int(m[2]), int(m[1]))
    if m := re.fullmatch(r"(\d{1,2})[ -]([a-z]{3,9})[ ,'-]*(\d{2}|\d{4})", text, re.I):
        month = next((i for i, name in enumerate(MONTHS, 1) if name.startswith(m[2].lower())), None)
        return _day(int(m[3]), month, int(m[1])) if month else None
    return None


@dataclass
class _Amount:
    value: float
    type: str | None  # what stands behind it, such as Dr
    exact: bool  # written with a point or commas, as amounts are and other numbers mostly are not
    number: bool  # a number in a workbook, not text
    column: int = -1


_AMOUNT = re.compile(r'([+-]?)\s*(?:₹|rs\.?|inr)?\s*([+-]?)((?:\d{1,3}(?:,\d{2,3})+|\d{1,9})(?:\.\d{1,2})?)\s*(dr|cr|debit|credit)?\.?', re.I)
_TYPE = re.compile(r'(dr|cr|debit|credit|adjust\.?|monthly emi|tax|payment|refund|debit \(tax\))\.?', re.I)


def _parse_amount(cell: Cell) -> _Amount | None:
    if isinstance(cell, int | float) and not isinstance(cell, bool):
        return _Amount(cell, None, True, True) if math.isfinite(cell) else None
    m = isinstance(cell, str) and _AMOUNT.fullmatch(cell.strip())
    if not m or re.match(r'0\d', m[3]):
        return None
    value = float(m[3].replace(',', ''))
    return _Amount(-value if '-' in (m[1], m[2]) else value, m[4], bool(re.search('[.,]', m[3])), False)


_PAYMENT = re.compile(r'payment received|\bcc payment\b|bbps payment|payment\s*-?\s*thank|autopay', re.I)
_CREDIT = re.compile(r'surcharge waiver|cashback|refund|reversal|conversion into emi|offuscredit', re.I)


def _clean(cell: Cell) -> str | None:
    return ' '.join(cell.split()) if isinstance(cell, str) and not re.fullmatch(r'[\s—–-]*', cell) else None


def parse_row(cells: list[Cell], shops: Shops = NO_SHOPS) -> tuple[Row, int] | None:
    """Reads one row by what each cell looks like and not by its place, because the columns differ between cards and
    from month to month. Also gives the place of the amount."""
    at = next((i for i, c in enumerate(cells) if parse_date(c)), None)
    if at is None:
        return None
    texts: list[str] = []
    amounts: list[_Amount] = []
    type_ = clock = None
    for i, cell in enumerate(cells[at + 1:], at + 1):
        if isinstance(cell, time):
            clock = cell.strftime('%H:%M:%S') if cell != time() else clock
            continue
        if isinstance(cell, datetime):
            continue
        amount, text = _parse_amount(cell), _clean(cell)
        if amount:
            amount.column = i
            amounts.append(amount)
        elif not text or parse_date(text):
            continue
        elif re.fullmatch(r'\d{1,2}:\d{2}(:\d{2})?', text):
            clock = text
        elif texts and not type_ and _TYPE.fullmatch(text) and (amounts or not is_bank_category(text)):
            type_ = text.lower()
        else:
            texts.append(text)
    pick = next((a for a in amounts if a.number), None) or next((a for a in amounts if a.type), None) \
        or next((a for a in amounts if a.exact), None) or next(iter(amounts), None)
    if not pick or not texts:
        return None

    merchant, *others = texts
    location = bank_category = reference = None
    notes = []
    for text in others:
        if not bank_category and is_bank_category(text):
            bank_category = text
        elif not reference and re.search(r'^ref#|\d{8,}', text, re.I):
            reference = re.sub(r'^ref#\s*', '', text, flags=re.I)
        elif not location and not re.search(r'\d', text) and len(text) < 40 and not re.search('emi credit', text, re.I):
            location = text
        else:
            notes.append(text)
    # "NAME, CITY" and "NAME CITY IN", as some statements write it
    if not location and not re.search(r'\bemi\b.*(prin|int)\b', merchant, re.I) \
            and (m := re.fullmatch(r'(.{3,}?),\s*([a-z][a-z .()]{2,})', merchant, re.I) or re.match(r'(.{3,}) ([A-Z]{3,}) IN(?= \(|$)', merchant, re.I)):
        location, merchant = m[2].strip(), (m[1] + merchant[m.end():]).strip()

    word = type_ or (pick.type or '').lower()
    if (_PAYMENT.search(merchant) and not word.startswith(('dr', 'debit'))) or word == 'payment':
        kind = 'payment'
    elif word:
        kind = 'credit' if word.startswith(('cr', 'adjust', 'refund')) else 'debit'
    else:
        kind = 'credit' if pick.value < 0 or _CREDIT.search(merchant) else 'debit'

    return Row(date=parse_date(cells[at]), time=clock, merchant=merchant[:200], location=location, category=categorize(merchant, bank_category, kind, shops),
               bank_category=bank_category, amount=cents(abs(pick.value)) / 100, kind=kind, counted=True, reference=reference,
               note='; '.join(notes) or None), pick.column


def split_text(text: str) -> list[list[str]]:
    """Cells copied from a spreadsheet (tabs) or CSV text, as rows of cells."""
    between = '\t' if '\t' in text else ';' if text.split('\n', 1)[0].count(';') > 1 else ','
    rows: list[list[str]] = [[]]
    cell: list[str] = []
    quoted = False
    i = 0
    while i < len(text):
        ch = text[i]
        if quoted:
            if ch != '"':
                cell.append(ch)
            elif text[i + 1:i + 2] == '"':
                cell.append('"')
                i += 1
            else:
                quoted = False
        elif ch == '"' and not cell:
            quoted = True
        elif ch == between:
            rows[-1].append(''.join(cell))
            cell = []
        elif ch == '\n':
            rows[-1].append(''.join(cell).removesuffix('\r'))
            cell = []
            rows.append([])
        else:
            cell.append(ch)
        i += 1
    rows[-1].append(''.join(cell))
    return [row for row in rows if any(c.strip() for c in row)]


def parse_text(text: str, shops: Shops = NO_SHOPS) -> tuple[list[Row], list[str]]:
    """The rows that were pasted, and the lines that are none."""
    rows, skipped = [], []
    for cells in split_text(text):
        if found := parse_row([cell[:LONGEST] for cell in cells], shops):
            rows.append(found[0])
        else:
            skipped.append(' '.join(cells).strip()[:120])
    settle(rows)
    return rows, skipped


def settle(rows: list[Row]):
    """Decides which rows are not part of the amount due."""
    credits = [r for r in rows if r.kind == 'credit' and r.counted]
    # A purchase moved to EMI appears with credits that cancel it; neither side is spending.
    emi_credits = [r for r in credits if re.search('emi|manufacturer cashback', r.merchant, re.I)]
    for r in rows:
        if r.kind == 'debit' and r.counted:
            _cancel(r, emi_credits)
    # "FP EMI" instalments already include the interest that is listed again below them.
    if any(re.match('FP EMI', r.merchant, re.I) for r in rows):
        for r in rows:
            if re.match('interest on emi', r.merchant, re.I):
                r.counted = False
    # Rows the owner left out by hand: leave out the refund that matches too.
    for r in rows:
        if r.kind == 'debit' and not r.counted:
            _cancel(r, credits)


def _cancel(debit: Row, credits: list[Row]):
    """Leaves out a purchase with the credit, or the two credits, that add up to it."""
    due = cents(debit.amount)
    open_ = [c for c in credits if c.counted]
    by_amount = defaultdict(list)
    for c in open_:
        by_amount[cents(c.amount)].append(c)
    if by_amount[due]:
        debit.counted = by_amount[due][0].counted = False
        return
    for a in open_:
        if b := next((b for b in by_amount.get(due - cents(a.amount), ()) if b is not a), None):
            debit.counted = a.counted = b.counted = False
            return


def total(rows: list[Row]) -> float:
    return sum(cents(r.amount) * (1 if r.kind == 'debit' else -1) for r in rows if r.counted and r.kind != 'payment') / 100
