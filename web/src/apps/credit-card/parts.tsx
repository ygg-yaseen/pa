import { useState } from 'react';
import { ArrowDown, ArrowUp, Pencil } from 'lucide-react';
import { patch, post } from '../../api.ts';
import { day, money, month, today } from '../../format.ts';
import { Field, Form, Modal, useUi } from '../../ui.tsx';
import { useMeta } from './index.tsx';
import { base, type Bill, colorOf, type Kind, kindName, type Tx } from './types.ts';

export const CardName = ({ name, color }: { name: string; color: number | null }) => <span className="card-name"><i style={{ background: colorOf(color) }} />{name}</span>;

export const num = (s: string) => (s.trim() === '' ? null : Number(s.replaceAll(',', '')));

export function PayDialog({ bill, onClose, onDone }: { bill: Pick<Bill, 'id' | 'card' | 'period' | 'amount'>; onClose: () => void; onDone: () => void }) {
  const { toast } = useUi();
  return (
    <Modal title="Mark as paid" onClose={onClose}>
      <Form submit="Mark as paid" onCancel={onClose} onSubmit={async (v) => {
        await patch(`${base}/statements/${bill.id}`, { paid_on: v.paid_on, paid_amount: num(v.paid_amount) });
        toast(`${bill.card}, ${month(bill.period)} marked as paid`); onClose(); onDone();
      }}>
        <p>{bill.card}, {month(bill.period)} statement: <b>{money(bill.amount)}</b></p>
        <div className="grid2">
          <Field label="Paid on"><input type="date" name="paid_on" defaultValue={today()} required /></Field>
          <Field label="Amount paid"><input name="paid_amount" type="number" step="0.01" min="0" defaultValue={Math.max(bill.amount, 0).toFixed(2)} required /></Field>
        </div>
      </Form>
    </Modal>);
}

export function TxDialog({ tx, statement, period, onClose, onDone }: { tx?: Tx; statement: number; period?: string; onClose: () => void; onDone: () => void }) {
  const { categories, reload } = useMeta();
  const { toast, confirm } = useUi();
  const [n, setN] = useState(0);
  const [kind, setKind] = useState<Kind>(tx?.kind ?? 'debit');
  const [last, setLast] = useState(tx?.date ?? (period === today().slice(0, 7) || !period ? today() : `${period}-01`));
  return (
    <Modal title={tx ? 'Edit transaction' : 'Add transaction'} onClose={onClose}>
      <Form key={n} submit={tx ? 'Save' : 'Add'} onCancel={onClose}
        extra={tx && <button type="button" className="link bad" onClick={() => { onClose(); confirm({ title: 'Delete this transaction?', body: `${tx.merchant}, ${money(tx.amount)}`, action: 'Delete', run: async () => { await post(`${base}/transactions/bulk`, { action: 'delete', ids: [tx.id] }); onDone(); } }); }}>Delete</button>}
        onSubmit={async (v) => {
          const body = {
            date: v.date, merchant: v.merchant, location: v.location, amount: num(v.amount), kind,
            category: kind === 'payment' ? 'Payment' : v.category.trim(), counted: v.counted === 'on', reference: v.reference, note: v.note,
          };
          if (tx) { await patch(`${base}/transactions/${tx.id}`, body); toast('Saved'); }
          else { await post(`${base}/statements/${statement}/transactions`, [body]); toast('Added'); }
          if (!categories.includes(body.category)) await reload();
          onDone();
          if (tx) onClose(); else { setLast(v.date); setN(n + 1); } // stay open for the next one
        }}>
        <div className="seg" role="group" aria-label="Type">{(Object.keys(kindName) as Kind[]).map((k) => <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{kindName[k]}</button>)}</div>
        <Field label="Merchant or description"><input name="merchant" defaultValue={tx?.merchant} maxLength={200} required autoFocus /></Field>
        <div className="grid2">
          <Field label="Amount (₹)"><input name="amount" type="number" step="0.01" min="0" defaultValue={tx?.amount} required /></Field>
          <Field label="Date"><input name="date" type="date" defaultValue={last} required /></Field>
          {kind !== 'payment' && <Field label="Category" hint="Pick one or type your own"><input name="category" list="cc-categories" defaultValue={tx?.category ?? ''} maxLength={60} required /></Field>}
          <Field label="City"><input name="location" defaultValue={tx?.location ?? ''} maxLength={100} /></Field>
          <Field label="Reference"><input name="reference" defaultValue={tx?.reference ?? ''} maxLength={100} /></Field>
          <Field label="Note"><input name="note" defaultValue={tx?.note ?? ''} maxLength={500} /></Field>
        </div>
        <datalist id="cc-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        {kind !== 'payment' && <label className="check"><input type="checkbox" name="counted" defaultChecked={tx?.counted ?? true} /> <span>Count in the statement total<small>Turn off for a purchase that was converted to EMI</small></span></label>}
        {kind === 'payment' && <><input type="hidden" name="counted" value="on" /><p className="muted">Payments settle the previous bill, so they are not added to this one.</p></>}
        {tx?.bank_category && <p className="muted">Bank’s category: {tx.bank_category}</p>}
      </Form>
    </Modal>);
}

export type Sort = { sort: string; dir: 'asc' | 'desc' };
export function TxTable({ rows, showCard, onEdit, selected, onSelect, order, onOrder }: {
  rows: Tx[]; showCard?: boolean; onEdit: (t: Tx) => void; selected?: Set<number>; onSelect?: (s: Set<number>) => void; order?: Sort; onOrder?: (s: Sort) => void;
}) {
  const all = rows.length > 0 && rows.every((r) => selected?.has(r.id));
  const toggle = (ids: number[], on: boolean) => { const s = new Set(selected); for (const i of ids) if (on) s.add(i); else s.delete(i); onSelect?.(s); };
  const Head = ({ k, children, right, wide }: { k: string; children: string; right?: boolean; wide?: boolean }) => (
    <th className={right ? 'right' : wide ? 'wide-only' : ''} aria-sort={order?.sort === k ? (order.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      {onOrder ? <button className="sort" onClick={() => onOrder({ sort: k, dir: order?.sort === k ? (order.dir === 'asc' ? 'desc' : 'asc') : k === 'date' || k === 'amount' ? 'desc' : 'asc' })}>
        {children}{order?.sort === k && (order.dir === 'asc' ? <ArrowUp /> : <ArrowDown />)}</button> : children}</th>);
  return (
    <div className="scroll"><table className="tx">
      <thead><tr>
        {onSelect && <th className="tick"><input type="checkbox" aria-label="Select all" checked={all} onChange={(e) => toggle(rows.map((r) => r.id), e.target.checked)} /></th>}
        <Head k="date">Date</Head><Head k="merchant">Merchant</Head><Head k="category" wide>Category</Head>{showCard && <Head k="card" wide>Card</Head>}<Head k="amount" right>Amount</Head><th><span className="sr">Edit</span></th>
      </tr></thead>
      <tbody>{rows.map((t) => (
        <tr key={t.id} className={t.counted ? '' : 'out'}>
          {onSelect && <td className="tick"><input type="checkbox" aria-label={`Select ${t.merchant}`} checked={selected?.has(t.id) ?? false} onChange={(e) => toggle([t.id], e.target.checked)} /></td>}
          <td className="nowrap">{day(t.date)}</td>
          <td><b>{t.merchant}</b><small className="phone-only">{[t.category, showCard && t.card].filter(Boolean).join(' · ')}</small>{(t.location || t.note || !t.counted) && <small>{[t.location, t.note, !t.counted && 'Not counted in total'].filter(Boolean).join(' · ')}</small>}</td>
          <td className="nowrap wide-only">{t.category}</td>
          {showCard && <td className="nowrap wide-only"><CardName name={t.card} color={t.color} /></td>}
          <td className={`right amount nowrap ${t.kind}`}>{t.kind === 'debit' ? '' : '− '}{money(t.amount)}{t.kind !== 'debit' && <small>{t.kind === 'payment' ? 'Payment' : 'Credit'}</small>}</td>
          <td className="tick"><button className="icon" aria-label={`Edit ${t.merchant}`} onClick={() => onEdit(t)}><Pencil /></button></td>
        </tr>))}</tbody>
    </table></div>);
}
