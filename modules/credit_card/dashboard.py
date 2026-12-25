"""The numbers of the dashboard. All of them come from the same filtered rows, so they always agree."""

import asyncio

from base.db import Database

from .filters import Filter, where


async def dashboard(db: Database, given: Filter) -> dict:
    condition, values = where(Filter(card=given.card, **{'from': given.from_ and given.from_[:7], 'to': given.to and given.to[:7]}))
    of_cards, cards_given = where(Filter(card=given.card))

    def also(extra: str) -> str:
        return f'{condition} and {extra}' if condition else f'where {extra}'

    def rows(query: str):
        return db.rows(query, *values)

    totals, by_month, by_category, category_month, merchants, largest, cards, open_ = await asyncio.gather(
        rows(f'''select coalesce(sum(net),0) spent, count(*) filter (where kind='debit' and counted) purchases,
              count(distinct period) months,
              coalesce(sum(net) filter (where category='Fees & interest'),0) fees,
              coalesce(sum(net) filter (where category='EMI'),0) emi,
              coalesce(sum(amount) filter (where kind='credit' and counted),0) credits
            from cc_tx {condition}'''),
        rows(f"select to_char(period,'YYYY-MM') period, card_id, card, color, sum(net) net from cc_tx {condition} group by 1,2,3,4 order by 1,2"),
        rows(f"select category, sum(net) net, count(*) count from cc_tx {also("kind<>'payment' and counted")} group by 1 order by 2 desc, 1"),
        rows(f"select to_char(period,'YYYY-MM') period, category, sum(net) net from cc_tx {also("kind<>'payment' and counted")} group by 1,2 order by 1,2"),
        rows(f'''select merchant_key merchant, sum(net) net, count(*) filter (where kind='debit') count from cc_tx
            {also("kind<>'payment' and counted and category not in ('EMI','Fees & interest')")} and merchant_key !~* 'surcharge waiver|consolidated fsw'
            group by 1 having sum(net) > 0 order by 2 desc, 1 limit 10'''),
        rows(f"select id, date, merchant, card, category, amount, statement_id from cc_tx {also("kind='debit' and counted")} order by amount desc, id limit 8"),
        rows(f'''select card_id, card, color, sum(net) net, count(*) filter (where kind='debit' and counted) purchases,
              coalesce(sum(net) filter (where category='Fees & interest'),0) fees, coalesce(max(amount) filter (where kind='debit' and counted),0) largest
            from cc_tx {condition} group by 1,2,3 order by 4 desc, 1'''),
        # What is owed does not depend on the chosen months, only on the card.
        db.rows(f'''select id, card_id, card, color, to_char(period,'YYYY-MM') period, due, amount, status from cc_bill
            {f'{of_cards} and' if of_cards else 'where'} status in ('unpaid','overdue') order by status, due nulls last, cc_bill.period desc, id''', *cards_given),
    )
    return {'totals': totals[0], 'byMonth': by_month, 'byCategory': by_category, 'categoryMonth': category_month,
            'merchants': merchants, 'largest': largest, 'cards': cards, 'open': open_}
