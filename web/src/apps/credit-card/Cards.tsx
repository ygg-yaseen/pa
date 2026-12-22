import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, Plus } from 'lucide-react';
import { del, patch, post, useGet } from '../../api.ts';
import { money0, plural } from '../../format.ts';
import { Empty, Field, Form, Loading, Modal, useUi } from '../../ui.tsx';
import { useMeta } from './index.tsx';
import { num } from './parts.tsx';
import { base, type Card, colorOf } from './types.ts';

const COLORS = ['Blue', 'Orange', 'Aqua', 'Yellow', 'Magenta', 'Green', 'Violet', 'Red'];

export function Cards() {
  const { data, error, reload } = useGet<Card[]>(`${base}/cards`);
  const { reload: reloadMeta } = useMeta();
  const { toast, confirm } = useUi();
  const [open, setOpen] = useState<Card | 'new' | null>(null);
  if (!data) return <div className="page"><Loading error={error} /></div>;
  const c = open === 'new' ? null : open;
  const done = async () => { await reload(); await reloadMeta(); };
  return (
    <div className="page">
      <div className="filters"><p className="muted grow">Only the last 4 digits are kept. Never enter a full card number, CVV or PIN.</p><button className="primary" onClick={() => setOpen('new')}><Plus /> Add card</button></div>
      {!data.length && <Empty title="No cards yet"><p>Add your first card, or <Link to="/credit-card/import">import your workbook</Link>.</p></Empty>}
      <div className="cards">{data.map((x) => { const used = x.credit_limit ? x.outstanding / x.credit_limit : null; return (
        <article key={x.id} className={`cc card ${x.archived ? 'archived' : ''}`} style={{ '--card': colorOf(x.color) } as React.CSSProperties}>
          <header><div><h2>{x.name}</h2><p className="muted">{[x.bank, x.network].filter(Boolean).join(' · ') || 'Bank not set'}{x.archived && ' · Closed'}</p></div><button className="icon" aria-label={`Edit ${x.name}`} onClick={() => setOpen(x)}><Pencil /></button></header>
          <p className="digits">•••• {x.last4 ?? '––––'}</p>
          <dl><div><dt>To pay</dt><dd>{money0(x.outstanding)}</dd></div><div><dt>Limit</dt><dd>{x.credit_limit ? money0(x.credit_limit) : '–'}</dd></div><div><dt>Bill / due day</dt><dd>{x.billing_day ?? '–'} / {x.due_day ?? '–'}</dd></div></dl>
          {used !== null && <div className="meter" role="meter" aria-label="Share of limit used by unpaid bills" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used * 100)}><i style={{ width: `${Math.min(Math.max(used, 0), 1) * 100}%` }} /><small>{Math.round(used * 100)}% of limit unpaid</small></div>}
          <Link to={`/credit-card/transactions?card=${x.id}`}>{plural(x.statements, 'statement')}, {money0(x.spent)} billed</Link>
        </article>); })}</div>
      {open && <Modal title={c ? `Edit ${c.name}` : 'Add card'} onClose={() => setOpen(null)}>
        <Form submit={c ? 'Save' : 'Add card'} onCancel={() => setOpen(null)}
          extra={c && <button type="button" className="link bad" onClick={() => { setOpen(null); confirm({ title: `Delete ${c.name}?`, body: `Its ${plural(c.statements, 'statement')} and all their transactions are erased. This cannot be undone. To keep the history, edit the card and mark it closed instead.`, action: 'Delete card', run: async () => { await del(`${base}/cards/${c.id}`); toast('Card deleted'); await done(); } }); }}>Delete</button>}
          onSubmit={async (v) => {
            const body = { name: v.name, bank: v.bank, network: v.network, last4: v.last4, credit_limit: num(v.credit_limit), billing_day: num(v.billing_day), due_day: num(v.due_day), color: num(v.color), notes: v.notes, archived: v.archived === 'on' };
            await (c ? patch(`${base}/cards/${c.id}`, body) : post(`${base}/cards`, body));
            toast(c ? 'Saved' : 'Card added'); setOpen(null); await done();
          }}>
          <div className="grid2">
            <Field label="Card name"><input name="name" defaultValue={c?.name} maxLength={60} required autoFocus /></Field>
            <Field label="Bank"><input name="bank" defaultValue={c?.bank ?? ''} maxLength={60} /></Field>
            <Field label="Network"><input name="network" list="cc-networks" defaultValue={c?.network ?? ''} maxLength={30} /><datalist id="cc-networks">{['Visa', 'Mastercard', 'RuPay', 'American Express', 'Diners Club'].map((n) => <option key={n} value={n} />)}</datalist></Field>
            <Field label="Last 4 digits"><input name="last4" inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="off" defaultValue={c?.last4 ?? ''} /></Field>
            <Field label="Credit limit (₹)"><input name="credit_limit" type="number" min="0" step="1" defaultValue={c?.credit_limit ?? ''} /></Field>
            <Field label="Colour in charts"><select name="color" defaultValue={c?.color ?? ''}><option value="">{c ? 'Grey' : 'Pick for me'}</option>{COLORS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}</select></Field>
            <Field label="Billing day" hint="Day of month the bill is made"><input name="billing_day" type="number" min="1" max="31" defaultValue={c?.billing_day ?? ''} /></Field>
            <Field label="Due day" hint="Fills in new statements’ due date"><input name="due_day" type="number" min="1" max="31" defaultValue={c?.due_day ?? ''} /></Field>
          </div>
          <Field label="Notes"><textarea name="notes" rows={2} maxLength={1000} defaultValue={c?.notes ?? ''} /></Field>
          {c && <label className="check"><input type="checkbox" name="archived" defaultChecked={c.archived} /> <span>Card is closed<small>Keeps its history, but no new statements</small></span></label>}
        </Form></Modal>}
    </div>);
}
