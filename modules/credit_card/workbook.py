"""Reads the "Credit Card" sheet of a workbook: cards side by side, with a row that names the month above each month's rows."""

import re
import zipfile
from dataclasses import asdict, dataclass
from datetime import datetime, time
from io import BytesIO

from base.web import MB, Problem

from .categories import NO_SHOPS, Shops
from .parse import LONGEST, MONTHS, Cell, Row, parse_date, parse_row, settle, total

LAST_ROW, LAST_COLUMN = 20_000, 200
LONGEST_FORMULA = 8192  # in Excel too
type Sheet = dict[tuple[int, int], Cell]


@dataclass
class Statement:
    card: str
    last4: str | None
    period: str
    rows: list[Row]
    computed: float
    sheet_total: float | None
    paid_on: str | None = None
    paid_amount: float | None = None

    def summary(self) -> dict:
        about = asdict(self) | {'period': self.period[:7], 'count': len(self.rows), 'left_out': sum(not r.counted for r in self.rows)}
        del about['rows']
        return about


def _cells(data: bytes, formulas: bool) -> Sheet:
    """The cells that hold something, formulas with their results. Or else only the formulas, as they are written."""
    from openpyxl import load_workbook  # only now, because it is slow to load and hardly ever needed
    book = load_workbook(BytesIO(data), read_only=True, data_only=not formulas)
    try:
        sheet = next((s for s in book.worksheets if re.search(r'credit\s*card', s.title, re.I)), None)
        if sheet is None:
            raise Problem(400, 'No sheet named "Credit Card" in this file')
        found = {}
        for row in sheet.iter_rows(max_row=LAST_ROW, max_col=LAST_COLUMN):
            for cell in row:
                value = getattr(cell.value, 'text', cell.value)  # a formula for several cells at once is an object
                if value is None or cell.data_type != 'f' if formulas else cell.data_type == 'e' or isinstance(value, bool):
                    continue
                if isinstance(value, str):
                    value = value[:LONGEST_FORMULA if formulas else LONGEST]
                if isinstance(value, str | int | float | datetime | time):
                    found[cell.row, cell.column] = value
        return found
    finally:
        book.close()


def _open(data: bytes) -> tuple[Sheet, Sheet]:
    try:
        # A workbook is a zip file. One that unpacks to far more than its size is made to harm.
        with zipfile.ZipFile(BytesIO(data)) as parts:
            if sum(p.file_size for p in parts.infolist()) > 300 * MB:
                raise Problem(400, 'This file is too large once unpacked')
        return _cells(data, False), _cells(data, True)
    except Problem:
        raise
    except Exception as e:  # there are many ways for a file to be damaged, or to be something else
        raise Problem(400, 'This is not a readable .xlsx file') from e


def _column(letters: str) -> int:
    number = 0
    for ch in letters:
        number = number * 26 + ord(ch) - 64
    return number


def _areas(formula: str):
    """The cells a formula names: from which row and column to which."""
    for m in re.finditer(r'\$?([A-Z]{1,2})\$?(\d{1,7})(?::\$?([A-Z]{1,2})\$?(\d{1,7}))?', formula):
        row, column = int(m[2]), _column(m[1])
        yield row, column, int(m[4] or row), _column(m[3] or m[1])


def parse_workbook(data: bytes, shops: Shops = NO_SHOPS) -> list[Statement]:
    cells, formulas = _open(data)
    typed = {at: value for at, value in cells.items() if at not in formulas}

    width = max((c for _, c in cells), default=0)
    last = max((r for r, _ in cells), default=0)
    starts = [c for c in range(1, width + 1) if str(cells.get((1, c), '')).strip().lower() == 'date' and cells.get((2, c))]
    if not starts:
        raise Problem(400, 'Could not find any cards: expected "Date" headings in row 1 and card names in row 2')

    # The name of a month may stand in any card's first column.
    sections: list[tuple[int, int, int]] = []  # month, first row, last row
    for r in range(3, last + 1):
        names = (str(cells.get((r, c), '')).strip().lower() for c in starts)
        month = next((MONTHS.index(name) + 1 for name in names if name in MONTHS), None)
        if month:
            if sections:
                sections[-1] = (*sections[-1][:2], r - 1)
            sections.append((month, r + 1, last))

    out: list[Statement] = []
    for month, first, end_row in sections:
        parsed: list[tuple[str, list[Row], float | None]] = []
        for k, start in enumerate(starts):
            end = (starts[k + 1] if k + 1 < len(starts) else width + 2) - 2  # the column before the next card is spare
            rows, places, areas, sheet_total = [], [], set(), None
            for r in range(first, end_row + 1):
                found = parse_row([typed.get((r, c)) for c in range(start, end + 1)], shops) if parse_date(cells.get((r, start))) else None
                if found:
                    row, column = found
                    side = typed.get((r, start - 1))
                    if isinstance(side, str) and side.strip():
                        row.note = '; '.join(filter(None, [row.note, side.strip()]))
                    rows.append(row)
                    places.append((r, start + column))
                for c in range(start, end + 2):
                    value = cells.get((r, c))
                    if not isinstance(value, int | float):
                        continue
                    if (r, c) in formulas:
                        if value:
                            areas.update(_areas(formulas[r, c]))
                            sheet_total = value if c <= end else sheet_total
                    elif c <= end and (not found or c > places[-1][1] + 1):
                        sheet_total = value
            if not rows:
                continue
            # The owner's total formula says which purchases belong to the bill.
            included = [any(top <= r <= bottom and left <= c <= right for top, left, bottom, right in areas) for r, c in places]
            if any(included):
                for row, belongs in zip(rows, included, strict=True):
                    if row.kind == 'debit' and not belongs:
                        row.counted = False
            settle(rows)
            parsed.append((str(cells[2, start]).strip(), rows, sheet_total))
        if not parsed:
            continue
        # The name of a month comes without a year: take the one that puts it closest to the newest transaction.
        year, newest = map(int, max(row.date for _, rows, _ in parsed for row in rows).split('-')[:2])
        year = min((year - 1, year, year + 1), key=lambda y: abs((y - year) * 12 + month - newest))
        for title, rows, sheet_total in parsed:
            m = re.fullmatch(r'(.*?)\s*-\s*(\d{4})', title)
            out.append(Statement(m[1] if m else title, m[2] if m else None, f'{year}-{month:02}-01', rows, total(rows), sheet_total))

    # A payment listed on one statement settles the card's previous one.
    for s in out:
        before = max((x for x in out if x.card == s.card and x.period < s.period), key=lambda x: x.period, default=None)
        paid = before and next((r for r in s.rows if r.kind == 'payment' and abs(r.amount - before.computed) <= 2), None)
        if paid:
            before.paid_on, before.paid_amount = paid.date, paid.amount
    return out
