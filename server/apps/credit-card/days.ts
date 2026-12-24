import { money } from '../../../shared/money.ts';
import type { PaApp } from '../registry.ts';

/** Bills on the day they have to be paid. */
export const days: PaApp['days'] = {
  name: 'Card payments',
  async read(db, from, to) {
    const { rows } = await db.query(`select id, card, color, amount, due, status, paid_on, to_char(period,'FMMonth YYYY') as month from cc_bill
      where due <= $2 and case when $1::date is null then status in ('unpaid','overdue') else due >= $1 and status <> 'nothing due' end order by due, id`, [from, to]);
    return rows.map((b) => ({ key: `bill ${b.id}`, day: b.due, title: `${b.card} bill`, value: money(b.amount), text: `Statement of ${b.month}`, color: `var(--card-${b.color ?? 0})`, done: b.status === 'paid' ? { word: 'Paid', day: b.paid_on } : null, path: `/credit-card/statements/${b.id}` }));
  },
};
