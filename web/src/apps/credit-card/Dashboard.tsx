import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useGet } from '../../api.ts';
import { addMonths, day, money, money0, month, plural, thisMonth } from '../../format.ts';
import { Empty, Loading, Status } from '../../ui.tsx';
import { HeatTable, MonthlyBars, RankBars } from './charts.tsx';
import { useMeta } from './index.tsx';
import { CardName, PayDialog } from './parts.tsx';
import { base, type Bill } from './types.ts';

type Data = {
  totals: { spent: number; purchases: number; months: number; fees: number; emi: number; credits: number };
  byMonth: { period: string; card_id: number; card: string; color: number | null; net: number }[];
  byCategory: { category: string; net: number; count: number }[];
  categoryMonth: { period: string; category: string; net: number }[];
  merchants: { merchant: string; net: number; count: number }[];
  largest: { id: number; date: string; merchant: string; card: string; category: string; amount: number; statement_id: number }[];
  cards: { card_id: number; card: string; color: number | null; net: number; purchases: number; fees: number; largest: number }[];
  open: Pick<Bill, 'id' | 'card' | 'color' | 'period' | 'due_date' | 'amount' | 'status'>[];
};

export function Dashboard() {
  const { cards, range } = useMeta();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [paying, setPaying] = useState<Data['open'][number] | null>(null);
  const now = thisMonth();
  const presets: Record<string, [string, string, string]> = {
    '3': ['Last 3 months', addMonths(now, -2), ''], '6': ['Last 6 months', addMonths(now, -5), ''], '12': ['Last 12 months', addMonths(now, -11), ''],
    year: ['This year', `${now.slice(0, 4)}-01`, `${now.slice(0, 4)}-12`], all: ['All time', '', ''],
  };
  const pick = params.get('range') ?? '12';
  const custom = pick === 'custom';
  const from = custom ? params.get('from') ?? '' : (presets[pick] ?? presets['12'])[1];
  const to = custom ? params.get('to') ?? '' : (presets[pick] ?? presets['12'])[2];
  const card = params.get('card') ?? '';
  const set = (o: Record<string, string>) => setParams((p) => { for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const scope = new URLSearchParams(Object.entries({ from, to, card }).filter(([, v]) => v));
  const { data: d, error, loading, reload } = useGet<Data>(`${base}/dashboard?${scope}`);
  const link = (extra: Record<string, string>) => `/credit-card/transactions?${new URLSearchParams({ ...Object.fromEntries(scope), ...extra })}`;

  if (!range.first) return <div className="page"><Empty title="Nothing here yet"><p>Bring in your Excel workbook, or add a card and its first statement.</p>
    <p className="actions"><Link className="button primary" to="/credit-card/import">Import workbook</Link><Link className="button" to="/credit-card/cards">Add a card</Link></p></Empty></div>;
  if (!d) return <div className="page"><Loading error={error} /></div>;

  const months = [...new Set(d.byMonth.map((r) => r.period))].sort();
  const bill = (p?: string) => d.byMonth.filter((r) => r.period === p).reduce((s, r) => s + r.net, 0);
  const latest = months.at(-1), before = months.at(-2);
  const change = latest && before && bill(before) > 0 ? Math.round((bill(latest) / bill(before) - 1) * 100) : null;
  const owed = d.open.reduce((s, b) => s + b.amount, 0);
  const cats = d.byCategory.filter((c) => c.net > 0);

  return (
    <div className="page" aria-busy={loading}>
      <div className="filters">
        <label><span className="sr">Period</span><select value={pick} onChange={(e) => set({ range: e.target.value, from: e.target.value === 'custom' ? range.first! : '', to: e.target.value === 'custom' ? range.last! : '' })}>
          {Object.entries(presets).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}<option value="custom">Choose months…</option></select></label>
        {custom && <><label>From <input type="month" value={from} onChange={(e) => set({ from: e.target.value })} /></label><label>to <input type="month" value={to} onChange={(e) => set({ to: e.target.value })} /></label></>}
        <label><span className="sr">Card</span><select value={card} onChange={(e) => set({ card: e.target.value })}><option value="">All cards</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <span className="muted">by statement month</span>
      </div>

      <div className="lead">
        <section className="card due">
          <h2>To pay</h2><p className="hero">{money0(owed)}</p>
          {!d.open.length ? <p className="muted">All statements are paid.</p> : <>
            <p className="muted">{plural(d.open.length, 'open statement')}, from any month</p>
            <ul className="rows">{d.open.slice(0, 5).map((b) => (
              <li key={b.id}><div className="grow"><Link to={`/credit-card/statements/${b.id}`}><CardName name={b.card} color={b.color} /></Link>
                <small>{month(b.period)}{b.due_date && ` · due ${day(b.due_date)}`}</small>{b.status === 'overdue' && <Status value="overdue" />}</div>
                <b>{money0(b.amount)}</b><button className="small" onClick={() => setPaying(b)}>Mark paid</button></li>))}</ul>{d.open.length > 5 && <Link to="/credit-card/statements?status=open">See all {d.open.length}</Link>}</>}
        </section>
        <section className="card">
          <h2>Bills by month</h2>
          {d.byMonth.length ? <MonthlyBars rows={d.byMonth} onPick={(p) => navigate(link({ from: p, to: p }))} /> : <p className="muted">No statements in this period.</p>}
        </section>
      </div>

      <dl className="tiles">
        <div><dt>Total billed</dt><dd>{money0(d.totals.spent)}</dd><small>{plural(d.totals.purchases, 'charge')} in {plural(d.totals.months, 'month')}</small></div>
        <div><dt>Average per month</dt><dd>{money0(d.totals.months ? d.totals.spent / d.totals.months : 0)}</dd></div>
        <div><dt>{latest ? month(latest) : 'Latest month'}</dt><dd>{money0(bill(latest))}</dd>{change !== null && <small className={change > 0 ? 'up' : 'down'}>{change > 0 ? '▲' : '▼'} {Math.abs(change)}% vs {month(before!)}</small>}</div>
        <div><dt>EMI instalments</dt><dd>{money0(d.totals.emi)}</dd></div>
        <div><dt>Fees, interest and tax</dt><dd>{money0(d.totals.fees)}</dd></div>
        <div><dt>Refunds and waivers</dt><dd>{money0(d.totals.credits)}</dd></div>
      </dl>

      <div className="two">
        <section className="card"><h2>Where it went</h2>
          <RankBars rows={cats.map((c) => ({ key: c.category, label: c.category, value: c.net, sub: `${plural(c.count, 'entry').replace('entrys', 'entries')}`, to: link({ category: c.category }) }))} /></section>
        <section className="card"><h2>Top merchants</h2>
          <RankBars rows={d.merchants.map((m) => ({ key: m.merchant, label: m.merchant, value: m.net, sub: plural(m.count, 'purchase'), to: link({ merchant: m.merchant }) }))} /></section>
      </div>

      <section className="card"><h2>Category by month</h2><p className="muted">Stronger blue means more was spent. Select a number to see its transactions.</p>
        <HeatTable rows={d.categoryMonth} categories={d.byCategory.map((c) => c.category)} link={(c, p) => link({ category: c, from: p, to: p })} /></section>

      <div className="two">
        <section className="card"><h2>Card comparison</h2><div className="scroll"><table>
          <thead><tr><th>Card</th><th className="right">Billed</th><th className="right">Charges</th><th className="right">Fees</th><th className="right">Largest</th></tr></thead>
          <tbody>{d.cards.map((c) => <tr key={c.card_id}><td><Link to={link({ card: String(c.card_id) })}><CardName name={c.card} color={c.color} /></Link></td><td className="right">{money0(c.net)}</td><td className="right">{c.purchases}</td><td className="right">{money0(c.fees)}</td><td className="right">{money0(c.largest)}</td></tr>)}</tbody></table></div></section>
        <section className="card"><h2>Largest charges</h2><div className="scroll"><table>
          <tbody>{d.largest.map((t) => <tr key={t.id}><td><Link to={`/credit-card/statements/${t.statement_id}`}><b>{t.merchant}</b></Link><small>{day(t.date)} · {t.card}</small></td><td className="right">{money(t.amount)}</td></tr>)}</tbody></table></div></section>
      </div>
      {paying && <PayDialog bill={paying} onClose={() => setPaying(null)} onDone={reload} />}
    </div>);
}
