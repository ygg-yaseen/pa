import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { patch, post, useGet } from '../../api.ts';
import { day, money, month, plural, thisMonth } from '../../format.ts';
import { Empty, Field, Form, Loading, Modal, Status, useUi } from '../../ui.tsx';
import { useMeta } from './index.tsx';
import { CardName, PayDialog } from './parts.tsx';
import { base, type Bill } from './types.ts';

export function Statements() {
  const { data, error, reload } = useGet<Bill[]>(`${base}/statements`);
  const { cards, reload: reloadMeta } = useMeta();
  const { toast } = useUi();
  const navigate = useNavigate();
  const [card, setCard] = useState('');
  const [status, setStatus] = useState(useSearchParams()[0].get('status') ?? '');
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Bill | null>(null);
  if (!data) return <div className="page"><Loading error={error} /></div>;
  const list = data.filter((b) => (!card || b.card_id === Number(card)) && (!status || (status === 'open' ? b.status === 'unpaid' || b.status === 'overdue' : b.status === status)));
  const months = [...new Set(list.map((b) => b.period))];
  const usable = cards.filter((c) => !c.archived);
  return (
    <div className="page">
      <div className="filters">
        <label><span className="sr">Card</span><select value={card} onChange={(e) => setCard(e.target.value)}><option value="">All cards</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <div className="seg" role="group" aria-label="Status">{[['', 'All'], ['open', 'To pay'], ['paid', 'Paid']].map(([k, n]) => <button key={k} aria-pressed={status === k} onClick={() => setStatus(k)}>{n}</button>)}</div>
        <span className="grow" />
        <button className="primary" disabled={!usable.length} onClick={() => setAdding(true)}><Plus /> Add statement</button>
      </div>
      {!list.length && <Empty title={data.length ? 'No statements match' : 'No statements yet'}>{!usable.length && <p><Link to="/credit-card/cards">Add a card</Link> first.</p>}</Empty>}
      {months.map((p) => { const rows = list.filter((b) => b.period === p); return (
        <section key={p} className="card flush month"><header><h2>{month(p)}</h2><b>{money(rows.reduce((s, b) => s + b.amount, 0))}</b></header>
          <ul className="rows bills">{rows.map((b) => (
            <li key={b.id}>
              <Link className="grow" to={`/credit-card/statements/${b.id}`}><CardName name={b.card} color={b.color} /><small>{plural(b.tx_count, 'transaction')}{b.due_date && ` · due ${day(b.due_date)}`}</small></Link>
              <b className="amount">{money(b.amount)}</b>
              <span className="state"><Status value={b.status} />{b.paid_on && <small>{day(b.paid_on)}</small>}</span>
              {b.paid_on ? <button className="small" onClick={async () => { try { await patch(`${base}/statements/${b.id}`, { paid_on: null }); toast('Marked as not paid'); await reload(); } catch (e) { toast((e as Error).message); } }}>Undo</button>
                : <button className="small" disabled={b.status === 'nothing due'} onClick={() => setPaying(b)}>Mark paid</button>}
            </li>))}</ul></section>); })}
      {paying && <PayDialog bill={paying} onClose={() => setPaying(null)} onDone={reload} />}
      {adding && <Modal title="Add statement" onClose={() => setAdding(false)}>
        <Form submit="Create" onCancel={() => setAdding(false)} onSubmit={async (v) => {
          const { id } = await post<{ id: number }>(`${base}/statements`, { card_id: Number(v.card), period: v.period });
          await reloadMeta(); navigate(`/credit-card/statements/${id}`);
        }}>
          <div className="grid2"><Field label="Card"><select name="card" defaultValue={card} required>{usable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field label="Statement month"><input type="month" name="period" defaultValue={thisMonth()} pattern="\d{4}-\d{2}" placeholder="YYYY-MM" required /></Field></div>
          <p className="muted">You can add its transactions on the next screen.</p>
        </Form></Modal>}
    </div>);
}
