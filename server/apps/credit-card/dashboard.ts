import type { Pool } from 'pg';
import { type Filter, where } from './filters.ts';

/** Everything on the dashboard comes from the same filtered rows, so the numbers always agree. */
export async function dashboard(db: Pool, filter: Filter) {
  const f = where({ card: filter.card, from: filter.from, to: filter.to });
  const and = (extra: string) => (f.sql ? `${f.sql} and ${extra}` : `where ${extra}`);
  const q = async (sql: string) => (await db.query(sql, f.values)).rows;
  const billScope = where({ card: filter.card });

  const [totals, byMonth, byCategory, categoryMonth, merchants, largest, cards, open] = await Promise.all([
    q(`select coalesce(sum(net),0) spent, count(*) filter (where kind='debit' and counted) purchases,
         count(distinct period) months,
         coalesce(sum(net) filter (where category='Fees & interest'),0) fees,
         coalesce(sum(net) filter (where category='EMI'),0) emi,
         coalesce(sum(amount) filter (where kind='credit' and counted),0) credits
       from cc_tx ${f.sql}`),
    q(`select to_char(period,'YYYY-MM') period, card_id, card, color, sum(net) net from cc_tx ${f.sql} group by 1,2,3,4 order by 1,2`),
    q(`select category, sum(net) net, count(*) count from cc_tx ${and(`kind<>'payment' and counted`)} group by 1 order by 2 desc`),
    q(`select to_char(period,'YYYY-MM') period, category, sum(net) net from cc_tx ${and(`kind<>'payment' and counted`)} group by 1,2`),
    q(`select merchant_key merchant, sum(net) net, count(*) filter (where kind='debit') count from cc_tx
       ${and(`kind<>'payment' and counted and category not in ('EMI','Fees & interest')`)} and merchant_key !~* 'surcharge waiver|consolidated fsw'
       group by 1 having sum(net) > 0 order by 2 desc limit 10`),
    q(`select id, date, merchant, card, category, amount, statement_id from cc_tx ${and(`kind='debit' and counted`)} order by amount desc, id limit 8`),
    q(`select card_id, card, color, sum(net) net, count(*) filter (where kind='debit' and counted) purchases,
         coalesce(sum(net) filter (where category='Fees & interest'),0) fees, coalesce(max(amount) filter (where kind='debit' and counted),0) largest
       from cc_tx ${f.sql} group by 1,2,3 order by 4 desc`),
    // What is owed does not depend on the chosen months, only on the card.
    db.query(`select id, card_id, card, color, to_char(period,'YYYY-MM') period, due_date, amount, status from cc_bill
       ${billScope.sql ? `${billScope.sql} and` : 'where'} status in ('unpaid','overdue') order by status, due_date nulls last, cc_bill.period desc`, billScope.values).then((r) => r.rows),
  ]);
  return { totals: totals[0], byMonth, byCategory, categoryMonth, merchants, largest, cards, open };
}
