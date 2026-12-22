import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Download, Search, SlidersHorizontal, X } from 'lucide-react';
import { post, useGet } from '../../api.ts';
import { day, money, month, plural } from '../../format.ts';
import { Empty, Loading, useUi } from '../../ui.tsx';
import { useMeta } from './index.tsx';
import { type Sort, TxDialog, TxTable } from './parts.tsx';
import { base, type Kind, kindName, type Tx } from './types.ts';

type Page = { rows: Tx[]; count: number; net: number; debits: number; credits: number; payments: number };
type Group = { key: string; label: string; count: number; net: number; gross: number; first: string; last: string };
const FILTERS = ['q', 'card', 'category', 'kind', 'from', 'to', 'dateFrom', 'dateTo', 'min', 'max', 'counted', 'merchant', 'location'];
const GROUPS = { card: 'Card', period: 'Statement month', category: 'Category', merchant: 'Merchant', location: 'City', kind: 'Type' };

export function Transactions() {
  const { cards, categories, reload: reloadMeta } = useMeta();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [more, setMore] = useState(['dateFrom', 'dateTo', 'min', 'max', 'counted'].some((k) => params.has(k)));
  const [version, setVersion] = useState(0);
  const { toast } = useUi();
  const v = (k: string) => params.get(k) ?? '';
  const set = (o: Record<string, string>) => setParams((p) => { for (const [k, x] of Object.entries(o)) if (x) p.set(k, x); else p.delete(k); return p; }, { replace: true });
  useEffect(() => { const t = setTimeout(() => { if (text !== v('q')) set({ q: text }); }, 250); return () => clearTimeout(t); }, [text]); // eslint-disable-line

  const filter = new URLSearchParams(FILTERS.flatMap((k) => (v(k) ? [[k, v(k)]] : [])));
  const group = v('group');
  const pick = (k: string, label: string, options: [string, string][]) => (
    <label><span className="sr">{label}</span><select value={v(k)} onChange={(e) => set({ [k]: e.target.value })}><option value="">{label}</option>{options.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></label>);
  const input = (k: string, label: string, type: string) => <label>{label} <input type={type} step={type === 'number' ? '0.01' : undefined} value={v(k)} onChange={(e) => set({ [k]: e.target.value })} /></label>;
  const active = [...filter.keys()].length > 0;

  async function download() {
    const r = await fetch(`/api${base}/transactions/export?${filter}`);
    if (!r.ok) { toast('Could not export'); return; }
    const url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement('a'), { href: url, download: 'transactions.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const changed = () => { setVersion((n) => n + 1); void reloadMeta(); };

  return (
    <div className="page">
      <div className="filters">
        <label className="search"><Search aria-hidden /><input type="search" placeholder="Search merchant, city, note, amount…" aria-label="Search" value={text} onChange={(e) => setText(e.target.value)} /></label>
        {pick('card', 'All cards', cards.map((c) => [String(c.id), c.name]))}
        {pick('category', 'All categories', categories.map((c) => [c, c]))}
        {pick('kind', 'All types', (Object.keys(kindName) as Kind[]).map((k) => [k, kindName[k]]))}
        <button onClick={() => setMore(!more)} aria-expanded={more}><SlidersHorizontal /> More filters</button>
        <span className="grow" />
        {pick('group', 'No grouping', Object.entries(GROUPS).map(([k, n]) => [k, `Group by ${n.toLowerCase()}`]))}
        <button onClick={download}><Download /> Export</button>
      </div>
      {more && <div className="filters more">
        {input('from', 'Statement from', 'month')}{input('to', 'to', 'month')}{input('dateFrom', 'Date from', 'date')}{input('dateTo', 'to', 'date')}{input('min', '₹ min', 'number')}{input('max', 'max', 'number')}
        {pick('counted', 'Counted or not', [['1', 'Counted in total'], ['0', 'Not counted']])}
      </div>}
      {active && <div className="chips">
        {(['from', 'to', 'merchant', 'location'] as const).filter((k) => v(k) && !(more && (k === 'from' || k === 'to'))).map((k) => (
          <button key={k} onClick={() => set({ [k]: '' })} aria-label={`Remove ${k} filter`}>{k === 'from' ? `From ${month(v(k))}` : k === 'to' ? `To ${month(v(k))}` : v(k)} <X /></button>))}
        <button className="link" onClick={() => { setText(''); setParams(group ? { group } : {}, { replace: true }); }}>Clear all filters</button></div>}
      {group in GROUPS ? <Groups key={group} by={group as keyof typeof GROUPS} filter={filter} version={version} changed={changed} /> : <List key={filter.toString()} filter={filter} version={version} changed={changed} full />}
    </div>);
}

function Groups({ by, filter, version, changed }: { by: keyof typeof GROUPS; filter: URLSearchParams; version: number; changed: () => void }) {
  const { data, error, loading } = useGet<Group[]>(`${base}/transactions/groups?by=${by}&${filter}&_=${version}`);
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  if (!data.length) return <Empty title="No transactions match" />;
  const name = (g: Group) => (by === 'period' ? month(g.key) : by === 'kind' ? kindName[g.key as Kind] : g.label || 'Not given');
  const narrow = (g: Group) => {
    const p = new URLSearchParams(filter);
    if (by === 'period') { p.set('from', g.key); p.set('to', g.key); } else p.set(by, g.key);
    return p;
  };
  return (
    <div className="card flush" aria-busy={loading}>
      <table className="groups"><thead><tr><th>{GROUPS[by]}</th><th className="right">Transactions</th><th className="wide-only">Dates</th><th className="right">Billed</th></tr></thead>
        {data.map((g) => (
          <tbody key={g.key}><tr className="group"><th><button className="sort" aria-expanded={open === g.key} onClick={() => setOpen(open === g.key ? null : g.key)}>{open === g.key ? <ChevronDown /> : <ChevronRight />}{name(g)}</button></th>
            <td className="right">{g.count}</td><td className="wide-only muted">{day(g.first)} – {day(g.last)}</td>
            <td className="right"><b>{by === 'kind' && g.key === 'payment' ? `${money(g.gross)} paid` : money(g.net)}</b></td></tr>
            {open === g.key && <tr><td colSpan={4} className="nest"><List filter={narrow(g)} version={version} changed={changed} /></td></tr>}</tbody>))}
      </table>
    </div>);
}

function List({ filter, version, changed, full }: { filter: URLSearchParams; version: number; changed: () => void; full?: boolean }) {
  const { categories } = useMeta();
  const { toast, confirm } = useUi();
  const [order, setOrder] = useState<Sort>({ sort: 'date', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set<number>());
  const [editing, setEditing] = useState<Tx | null>(null);
  const size = 50;
  const { data, error, loading, reload } = useGet<Page>(`${base}/transactions?${filter}&sort=${order.sort}&dir=${order.dir}&page=${page}&size=${size}&_=${version}`);
  if (!data) return <Loading error={error} />;
  if (!data.count) return <Empty title="No transactions match"><p>Try fewer filters or another word.</p></Empty>;
  const pages = Math.ceil(data.count / size);
  const bulk = async (body: object, done: string) => {
    try {
      await post(`${base}/transactions/bulk`, { ...body, ids: [...selected] });
      toast(done); setSelected(new Set()); setPage(1); changed();
    } catch (e) { toast((e as Error).message); }
  };
  const done = () => { void reload(); changed(); };
  return (
    <div className={full ? 'card flush' : ''} aria-busy={loading}>
      {selected.size > 0 ? <div className="bar" role="region" aria-label="Selected transactions"><b>{selected.size} selected</b>
        <select value="" aria-label="Change category" onChange={(e) => bulk({ action: 'category', category: e.target.value }, 'Category changed')}><option value="" disabled>Change category…</option>{categories.map((c) => <option key={c}>{c}</option>)}</select>
        <button onClick={() => bulk({ action: 'counted', counted: false }, 'Left out of totals')}>Don’t count</button><button onClick={() => bulk({ action: 'counted', counted: true }, 'Counted in totals')}>Count</button>
        <button className="bad" onClick={() => confirm({ title: `Delete ${plural(selected.size, 'transaction')}?`, body: 'This cannot be undone.', action: 'Delete', run: () => bulk({ action: 'delete' }, 'Deleted') })}>Delete</button>
        <button className="link" onClick={() => setSelected(new Set())}>Cancel</button></div>
        : full && <div className="bar summary"><b>{plural(data.count, 'transaction')}</b><span>Charges {money(data.debits)}</span><span>Credits {money(data.credits)}</span><span>Net billed <b>{money(data.net)}</b></span>{data.payments > 0 && <span className="muted">Bill payments {money(data.payments)}</span>}</div>}
      <TxTable rows={data.rows} showCard onEdit={setEditing} selected={selected} onSelect={setSelected} order={order} onOrder={(o) => { setOrder(o); setPage(1); }} />
      {pages > 1 && <div className="bar pager"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
      {editing && <TxDialog tx={editing} statement={editing.statement_id} onClose={() => setEditing(null)} onDone={done} />}
    </div>);
}
