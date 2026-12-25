"""Card payments in the Planner, on the day they are due."""

from base.db import Database
from modules.credit_card.money import rupees
from modules.planner import offers
from modules.planner.offers import Entry, Offer


async def bills(db: Database, since: str | None, until: str) -> list[Entry]:
    rows = await db.rows('''select id, card, color, amount, due, status, paid_on, to_char(period,'FMMonth YYYY') as month from cc_bill
        where due <= $2 and case when $1::date is null then status in ('unpaid','overdue') else due >= $1 and status <> 'nothing due' end order by due, id''', since, until)
    return [{
        'key': f'bill {b["id"]}', 'day': b['due'], 'title': f'{b["card"]} bill', 'value': rupees(b['amount']), 'text': f'Statement of {b["month"]}',
        'color': f'var(--card-{b["color"] or 0})', 'done': {'word': 'Paid', 'day': b['paid_on']} if b['status'] == 'paid' else None,
        'path': f'/credit-card/statements/{b["id"]}'} for b in rows]


async def start(db: Database):
    offers.offer(db, Offer('credit-card', 'Credit Card', 'Card payments', bills))


async def stop(db: Database):
    offers.withdraw(db, 'credit-card')


async def changed(db: Database, id: str):
    if id == 'credit-card':
        offers.changed(db)
