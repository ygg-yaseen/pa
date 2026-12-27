"""Credit Card's addresses, below /api/apps/credit-card."""

import asyncio
import calendar
import json
import re
from dataclasses import asdict
from typing import Annotated, Literal

from fastapi import Query, Request, Response
from pydantic import Field

from base.db import Queries
from base.fields import Amount, Day, Id, MaybeDay, Month, maybe_words, part_of, sent, whole, words
from base.sessions import Db
from base.web import MB, Body, Exactly, Problem, Router, read, rule

from .categories import Shops, categories
from .dashboard import dashboard
from .filters import Filter, group_by, where
from .parse import parse_text
from .workbook import parse_workbook

router = Router()

OK = {'ok': True}
DayOfMonth = whole(1, 31)


class Card(Exactly):
    name: words(60, 'Give the card a name')
    bank: maybe_words(60) = None
    network: maybe_words(30) = None
    last4: Annotated[str | None, rule(lambda v: not v or re.fullmatch('[0-9]{4}', v), 'Last 4 digits only')] = None
    credit_limit: Amount | None = None
    billing_day: DayOfMonth | None = None
    due_day: DayOfMonth | None = None
    color: whole(1, 8) | None = None
    notes: maybe_words(1000) = None
    archived: bool = False


class Transaction(Exactly):
    date: Day
    time: Annotated[str | None, Field(pattern=r'^[0-9]{2}:[0-9]{2}(:[0-9]{2})?$')] = None
    merchant: words(200, 'Enter a description')
    location: maybe_words(100) = None
    category: words(60, 'Choose a category')
    bank_category: maybe_words(60) = None
    amount: Amount
    kind: Literal['debit', 'credit', 'payment']
    counted: bool = True
    reference: maybe_words(100) = None
    note: maybe_words(500) = None


class Statement(Exactly):
    statement_date: MaybeDay = None
    due_date: MaybeDay = None
    amount_override: Annotated[float | None, Field(le=1e11, ge=-1e11)] = None
    min_due: Amount | None = None
    paid_on: MaybeDay = None
    paid_amount: Amount | None = None
    notes: maybe_words(1000) = None


CardChange, TransactionChange, StatementChange = map(part_of, (Card, Transaction, Statement))


def found[T](row: T | None) -> T:
    if not row:
        raise Problem(404, 'Not found')
    return row


async def _update(db: Queries, table: str, id: int, values: dict):
    """The names of columns always come from the models above, never from the request."""
    if not values:
        raise Problem(400, 'Nothing to change')
    changes = ', '.join(f'{name}=${n}' for n, name in enumerate(values, 2))
    found(await db.run(f'update {table} set {changes} where id=$1', id, *values.values()))


async def _insert(db: Queries, statement: int, rows: list[dict]):
    await db.run('''insert into cc_transaction(statement_id,date,time,merchant,location,category,bank_category,amount,kind,counted,reference,note)
        select $1, x.* from jsonb_to_recordset($2) as x(date date, time time, merchant text, location text, category text,
          bank_category text, amount numeric, kind text, counted boolean, reference text, note text)''', statement, json.dumps(rows))


async def _shops(db: Queries) -> Shops:
    """What each shop was for most of the time."""
    rows = await db.rows('''select merchant_key, category from cc_tx where kind <> 'payment' and category <> 'Other'
        group by 1, 2 order by count(*), max(date)''')
    return Shops({r['merchant_key']: r['category'] for r in rows})


# Cards

@router.get('/meta')
async def meta(db: Db):
    cards = await db.rows('select id, name, last4, color, archived, billing_day, due_day from cc_card order by archived, id')
    used = {r['category'] for r in await db.rows('select distinct category from cc_transaction')}
    months = await db.one("select to_char(min(period),'YYYY-MM') first, to_char(max(period),'YYYY-MM') last from cc_statement")
    return {'cards': cards, 'categories': categories + sorted(used.difference(categories)), 'range': months}


@router.get('/cards')
async def list_cards(db: Db):
    return await db.rows('''
        select c.*, coalesce(b.outstanding,0) outstanding, coalesce(b.statements,0) statements, coalesce(t.spent,0) spent
        from cc_card c
        left join (select card_id, count(*) statements, sum(amount) filter (where status in ('unpaid','overdue')) outstanding from cc_bill group by 1) b on b.card_id=c.id
        left join (select card_id, sum(net) spent from cc_tx group by 1) t on t.card_id=c.id
        order by c.archived, c.id''')


async def _free_color(db: Queries) -> int | None:
    """A ninth card is shown in grey rather than sharing a colour."""
    return await db.value('select n from generate_series(1,8) n where n not in (select color from cc_card where color is not null) order by n limit 1')


@router.post('/cards', status_code=201)
async def new_card(b: Card, db: Db):
    card = b.model_dump() | {'last4': b.last4 or None, 'color': b.color or await _free_color(db)}
    places = ','.join(f'${n}' for n in range(1, len(card) + 1))
    return await db.one(f'insert into cc_card({",".join(card)}) values ({places}) returning id', *card.values())


@router.patch('/cards/{id}')
async def change_card(id: Id, b: CardChange, db: Db):
    values = sent(b)
    await _update(db, 'cc_card', id, values | ({'last4': values['last4'] or None} if 'last4' in values else {}))
    return OK


@router.delete('/cards/{id}')
async def delete_card(id: Id, db: Db):
    found(await db.run('delete from cc_card where id=$1', id))
    return OK


# Statements

BILL = "select *, to_char(period,'YYYY-MM') as period from cc_bill"


@router.get('/statements')
async def list_statements(db: Db):
    return await db.rows(f'{BILL} order by cc_bill.period desc, card_id')


class NewStatement(Body):
    card_id: whole(1, 2**31 - 1, 'Choose a card')
    period: Month


def _day_in(period: str, day: int, months_later: int = 0) -> str:
    """The 31st of a short month is its last day."""
    year, month = map(int, period.split('-')[:2])
    year, month = year + (month - 1 + months_later) // 12, (month - 1 + months_later) % 12 + 1
    return f'{year}-{month:02}-{min(day, calendar.monthrange(year, month)[1]):02}'


@router.post('/statements', status_code=201)
async def new_statement(b: NewStatement, db: Db):
    card = found(await db.one('select billing_day, due_day from cc_card where id=$1', b.card_id))
    billing, due = card['billing_day'], card['due_day']
    row = await db.one('insert into cc_statement(card_id,period,statement_date,due_date) values ($1,$2,$3,$4) on conflict do nothing returning id',
                       b.card_id, b.period, billing and _day_in(b.period, billing), due and _day_in(b.period, due, 1 if billing and due <= billing else 0))
    if not row:
        raise Problem(409, 'This card already has a statement for that month')
    return row


@router.get('/statements/{id}')
async def statement(id: Id, db: Db):
    bill = found(await db.one(f'{BILL} where id=$1', id))
    return bill | {'transactions': await db.rows('select * from cc_tx where statement_id=$1 order by date, id', id)}


@router.patch('/statements/{id}')
async def change_statement(id: Id, b: StatementChange, db: Db):
    values = sent(b)
    if 'paid_on' in values:
        if values['paid_on'] is None:
            values['paid_amount'] = None  # unpaid again
        elif values.get('paid_amount') is None:
            values['paid_amount'] = found(await db.one('select greatest(amount,0) amount from cc_bill where id=$1', id))['amount']
    await _update(db, 'cc_statement', id, values)
    return OK


@router.delete('/statements/{id}')
async def delete_statement(id: Id, db: Db):
    found(await db.run('delete from cc_statement where id=$1', id))
    return OK


@router.post('/statements/{id}/transactions', status_code=201)
async def add_transactions(id: Id, rows: Annotated[list[Transaction], Field(min_length=1, max_length=2000)], db: Db):
    async with db.transaction() as t:
        found(await t.one('select 1 from cc_statement where id=$1 for share', id))
        await _insert(t, id, [r.model_dump() for r in rows])
    return {'added': len(rows)}


class Pasted(Body):
    text: Annotated[str, Field(max_length=500_000)]


@router.post('/parse')
async def parse(b: Pasted, db: Db):
    """Turns pasted rows into transactions to look over; saves nothing."""
    rows, skipped = await asyncio.to_thread(parse_text, b.text, await _shops(db))
    return {'rows': [asdict(r) for r in rows], 'skipped': skipped}


# Transactions

SORTS = {'date': 'date', 'amount': 'amount', 'merchant': 'merchant_key', 'category': 'category', 'card': 'card'}


class Listing(Filter):
    sort: Literal['date', 'amount', 'merchant', 'category', 'card'] = 'date'
    dir: Literal['asc', 'desc'] = 'desc'
    page: Annotated[int, Field(ge=1, le=100_000)] = 1
    size: Annotated[int, Field(ge=1, le=500)] = 50


@router.get('/transactions')
async def list_transactions(f: Annotated[Listing, Query()], db: Db):
    condition, values = where(f)
    rows = await db.rows(f'''select *, to_char(period,'YYYY-MM') as period from cc_tx {condition}
        order by {SORTS[f.sort]} {f.dir}, id {f.dir} limit {f.size} offset {(f.page - 1) * f.size}''', *values)
    sums = await db.one(f'''select count(*) count, coalesce(sum(net),0) net,
        coalesce(sum(amount) filter (where kind='debit' and counted),0) debits, coalesce(sum(amount) filter (where kind='credit' and counted),0) credits,
        coalesce(sum(amount) filter (where kind='payment'),0) payments from cc_tx {condition}''', *values)
    return {'rows': rows} | sums


class Grouping(Filter):
    by: Literal['card', 'period', 'category', 'merchant', 'kind', 'location']


@router.get('/transactions/groups')
async def groups(f: Annotated[Grouping, Query()], db: Db):
    key, label = group_by[f.by]
    condition, values = where(f)
    return await db.rows(f'''select {key} as key, {label} as label, count(*) count, sum(net) net, sum(amount) gross, min(date) first, max(date) last
        from cc_tx {condition} group by 1 order by {'1 desc' if f.by == 'period' else 'sum(net) desc, 1'} limit 1000''', *values)


COLUMNS = ['date', 'time', 'card', 'statement', 'merchant', 'location', 'category', 'bank_category', 'amount', 'kind', 'counted', 'reference', 'note']


def _csv(value) -> str:
    match value:
        case None:
            return ''
        case bool():
            return 'true' if value else 'false'
        case float():
            return f'{value:.2f}'.rstrip('0').rstrip('.')
    text = str(value)
    if text.startswith(('=', '+', '-', '@', '\t', '\r')):  # stops spreadsheets from running text as a formula
        text = f"'{text}"
    return '"' + text.replace('"', '""') + '"' if re.search(r'[",\n\r]', text) else text


@router.get('/transactions/export')
async def export(f: Annotated[Filter, Query()], db: Db):
    condition, values = where(f)
    rows = await db.rows(f"select *, to_char(period,'YYYY-MM') as statement from cc_tx {condition} order by date, id", *values)
    lines = [','.join(COLUMNS), *(','.join(_csv(r[c]) for c in COLUMNS) for r in rows)]
    return Response('\ufeff' + '\r\n'.join(lines), media_type='text/csv', headers={'content-disposition': 'attachment; filename="transactions.csv"'})


@router.patch('/transactions/{id}')
async def change_transaction(id: Id, b: TransactionChange, db: Db):
    await _update(db, 'cc_transaction', id, sent(b))
    return OK


class _Several(Body):
    ids: Annotated[list[whole(1, 2**31 - 1)], Field(min_length=1, max_length=5000)]


class Delete(_Several):
    action: Literal['delete']


class SetCategory(_Several):
    action: Literal['category']
    category: words(60, 'Choose a category')


class SetCounted(_Several):
    action: Literal['counted']
    counted: bool


@router.post('/transactions/bulk')
async def change_several(b: Annotated[Delete | SetCategory | SetCounted, Field(discriminator='action')], db: Db):
    match b:
        case Delete():
            changed = await db.run('delete from cc_transaction where id = any($1)', b.ids)
        case SetCategory():
            changed = await db.run('update cc_transaction set category=$2 where id = any($1)', b.ids, b.category)
        case SetCounted():
            changed = await db.run('update cc_transaction set counted=$2 where id = any($1)', b.ids, b.counted)
    return {'changed': changed}


# Dashboard and workbook

@router.get('/dashboard')
async def show_dashboard(f: Annotated[Filter, Query()], db: Db):
    return await dashboard(db, f)


@router.post('/import')
async def import_workbook(request: Request, db: Db, commit: str = ''):
    """Shows what is in a workbook, and with commit=1 also saves it."""
    data = await read(request, 15 * MB)
    if not data:
        raise Problem(400, 'Choose an .xlsx file')
    statements = await asyncio.to_thread(parse_workbook, data, await _shops(db))
    have = {r['k'] for r in await db.rows("select lower(card) || to_char(period,'YYYY-MM-DD') k from cc_bill")}
    listed = [(s, s.card.lower() + s.period in have) for s in statements]
    if commit == '1':
        async with db.transaction() as t:
            for s, exists in listed:
                if exists:
                    continue  # importing again never duplicates or overwrites a month
                card = await t.value('select id from cc_card where lower(name)=lower($1)', s.card) \
                    or await t.value('insert into cc_card(name,last4,color) values ($1,$2,$3) returning id', s.card, s.last4, await _free_color(t))
                id = await t.value('insert into cc_statement(card_id,period,paid_on,paid_amount) values ($1,$2,$3,$4) returning id', card, s.period, s.paid_on, s.paid_amount)
                await _insert(t, id, [asdict(r) for r in s.rows])
    return [s.summary() | {'exists': exists} for s, exists in listed]
