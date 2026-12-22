import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ClipboardPaste, Pencil, Plus } from 'lucide-react';
import { del, patch, post, useGet } from '../../api.ts';
import { day, money, month, plural } from '../../format.ts';
import { Empty, Field, Form, Loading, Modal, Status, useUi } from '../../ui.tsx';
import { useMeta } from './index.tsx';
import { num, PayDialog, TxDialog, TxTable } from './parts.tsx';
import { base, type Bill, colorOf, type Kind, kindName, type NewTx, type Tx } from './types.ts';

type Detail = Bill & { transactions: Tx[] };

export function StatementPage() {
  const { id } = useParams();
  const { data: s, error, reload } = useGet<Detail>(`${base}/statements/${id}`);
  const { reload: reloadMeta } = useMeta();
  const { toast, confirm } = useUi();
  const navigate = useNavigate();
  const [open, setOpen] = useState<'add' | 'paste' | 'edit' | 'pay' | Tx | null>(null);
  if (!s) return <div className="page"><Loading error={error} /></div>;
  const close = () => setOpen(null);
  const out = s.transactions.filter((t) => !t.counted).length;
  return (
    <div className="page">
      <Link className="back" to="/credit-card/statements"><ArrowLeft /> Statements</Link>
      <header className="top"><div><h1><i className="dot" style={{ background: colorOf(s.color) }} />{s.card}{s.last4 && <span className="muted"> •••• {s.last4}</span>}</h1><p className="muted">{month(s.period)} statement</p></div>
        <span className="grow" />
        <button onClick={() => setOpen('edit')}><Pencil /> Edit details</button>
        {!s.paid_on && s.status !== 'nothing due' && <button className="primary" onClick={() => setOpen('pay')}>Mark as paid</button>}</header>
      <dl className="tiles four">
        <div><dt>Amount due</dt><dd>{money(s.amount)}</dd><small>{s.amount_override !== null ? `Entered by you. Transactions add up to ${money(s.computed)}` : 'From the transactions below'}</small></div>
        <div><dt>Status</dt><dd><Status value={s.status} /></dd>{s.paid_on && <small>{money(s.paid_amount ?? 0)} on {day(s.paid_on)}</small>}</div>
        <div><dt>Due date</dt><dd>{day(s.due_date)}</dd>{s.min_due !== null && <small>Minimum {money(s.min_due)}</small>}</div>
        <div><dt>Statement date</dt><dd>{day(s.statement_date)}</dd></div>
      </dl>
      {s.notes && <p className="card">{s.notes}</p>}
      <section className="card flush">
        <div className="bar"><b>{plural(s.transactions.length, 'transaction')}</b>{out > 0 && <span className="muted">{out} not counted</span>}<span className="grow" />
          <button onClick={() => setOpen('paste')}><ClipboardPaste /> Paste rows</button><button className="primary" onClick={() => setOpen('add')}><Plus /> Add</button></div>
        {s.transactions.length ? <TxTable rows={s.transactions} onEdit={setOpen} /> : <Empty title="No transactions yet"><p>Add them one at a time, or copy the rows from your statement or a spreadsheet and paste them.</p></Empty>}
      </section>
      {open === 'pay' && <PayDialog bill={s} onClose={close} onDone={reload} />}
      {open === 'add' && <TxDialog statement={s.id} period={s.period} onClose={close} onDone={reload} />}
      {open === 'paste' && <Paste statement={s.id} onClose={close} onDone={async () => { await reload(); await reloadMeta(); }} />}
      {open && typeof open === 'object' && <TxDialog tx={open} statement={s.id} onClose={close} onDone={reload} />}
      {open === 'edit' && <Modal title="Statement details" onClose={close}>
        <Form submit="Save" onCancel={close}
          extra={<button type="button" className="link bad" onClick={() => { close(); confirm({ title: 'Delete this statement?', body: `${s.card}, ${month(s.period)} and its ${plural(s.transactions.length, 'transaction')} are erased. This cannot be undone.`, action: 'Delete', run: async () => { await del(`${base}/statements/${s.id}`); await reloadMeta(); navigate('/credit-card/statements'); } }); }}>Delete</button>}
          onSubmit={async (v) => {
            await patch(`${base}/statements/${s.id}`, { statement_date: v.statement_date, due_date: v.due_date, amount_override: num(v.amount_override), min_due: num(v.min_due), notes: v.notes, paid_on: v.paid_on, paid_amount: v.paid_on ? num(v.paid_amount) : null });
            toast('Saved'); close(); await reload();
          }}>
          <div className="grid2">
            <Field label="Statement date"><input type="date" name="statement_date" defaultValue={s.statement_date ?? ''} /></Field>
            <Field label="Due date"><input type="date" name="due_date" defaultValue={s.due_date ?? ''} /></Field>
            <Field label="Amount due (₹)" hint={`Leave empty to use ${money(s.computed)}`}><input type="number" step="0.01" name="amount_override" defaultValue={s.amount_override ?? ''} /></Field>
            <Field label="Minimum due (₹)"><input type="number" step="0.01" min="0" name="min_due" defaultValue={s.min_due ?? ''} /></Field>
            <Field label="Paid on" hint="Empty means not paid"><input type="date" name="paid_on" defaultValue={s.paid_on ?? ''} /></Field>
            <Field label="Amount paid (₹)"><input type="number" step="0.01" min="0" name="paid_amount" defaultValue={s.paid_amount ?? ''} /></Field>
          </div>
          <Field label="Notes"><textarea name="notes" rows={2} maxLength={1000} defaultValue={s.notes ?? ''} /></Field>
        </Form></Modal>}
    </div>);
}

function Paste({ statement, onClose, onDone }: { statement: number; onClose: () => void; onDone: () => Promise<void> }) {
  const { categories } = useMeta();
  const { toast } = useUi();
  const [rows, setRows] = useState<NewTx[] | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const change = (i: number, o: Partial<NewTx>) => setRows(rows!.map((r, k) => (k === i ? { ...r, ...o } : r)));
  if (!rows) return (
    <Modal title="Paste rows" onClose={onClose} wide>
      <Form submit="Review" onCancel={onClose} onSubmit={async (v) => {
        const r = await post<{ rows: NewTx[]; skipped: string[] }>(`${base}/parse`, { text: v.text });
        if (!r.rows.length) throw new Error('No transactions found. Each row needs a date, a description and an amount.');
        setRows(r.rows); setSkipped(r.skipped);
      }}>
        <p className="muted">Copy rows from Excel, Google Sheets or a CSV file. Columns can be in any order as long as each row starts with a date (day first).</p>
        <Field label="Rows"><textarea name="text" rows={10} className="mono" placeholder={'05/12/2026\tMERCHANT NAME\tCITY\t1,250.00\tDebit'} required autoFocus /></Field>
      </Form></Modal>);
  const total = rows.reduce((s, r) => s + (!r.counted || r.kind === 'payment' ? 0 : r.kind === 'debit' ? r.amount : -r.amount), 0);
  return (
    <Modal title={`Review ${plural(rows.length, 'transaction')}`} onClose={onClose} wide>
      <Form submit={`Add ${plural(rows.length, 'transaction')}`} onCancel={() => setRows(null)} onSubmit={async () => { await post(`${base}/statements/${statement}/transactions`, rows); toast(`Added ${plural(rows.length, 'transaction')}`); onClose(); await onDone(); }}>
        <div className="scroll review"><table><thead><tr><th>Date</th><th>Merchant</th><th>Category</th><th>Type</th><th>Count</th><th className="right">Amount</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className={r.counted ? '' : 'out'}><td className="nowrap">{day(r.date)}</td><td>{r.merchant}{r.location && <small>{r.location}</small>}</td>
            <td><select aria-label="Category" value={r.category} onChange={(e) => change(i, { category: e.target.value })}>{categories.map((c) => <option key={c}>{c}</option>)}</select></td>
            <td><select aria-label="Type" value={r.kind} onChange={(e) => change(i, { kind: e.target.value as Kind })}>{(Object.keys(kindName) as Kind[]).map((k) => <option key={k} value={k}>{kindName[k]}</option>)}</select></td>
            <td><input type="checkbox" aria-label="Count in total" checked={r.counted} onChange={(e) => change(i, { counted: e.target.checked })} /></td>
            <td className="right nowrap">{money(r.amount)}</td></tr>)}</tbody></table></div>
        <p>These add <b>{money(total)}</b> to the statement.</p>
        {skipped.length > 0 && <details><summary>{plural(skipped.length, 'line')} skipped (no date or amount)</summary><ul>{skipped.map((x, i) => <li key={i}>{x}</li>)}</ul></details>}
      </Form></Modal>);
}
