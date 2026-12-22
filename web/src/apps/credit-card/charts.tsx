import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { money, money0, month, monthShort, short } from '../../format.ts';
import { colorOf } from './types.ts';

type MonthRow = { period: string; card_id: number; card: string; color: number | null; net: number };

const niceStep = (max: number) => {
  const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
};

/** Monthly bills, stacked by card. */
export function MonthlyBars({ rows, onPick }: { rows: MonthRow[]; onPick: (period: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(700);
  const [hot, setHot] = useState<string | null>(null);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(e.contentRect.width));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);

  const cards = [...new Map(rows.map((r) => [r.card_id, r])).values()].sort((a, b) => a.card_id - b.card_id);
  const periods = [...new Set(rows.map((r) => r.period))].sort();
  const value = new Map(rows.map((r) => [`${r.period}|${r.card_id}`, r.net]));
  const at = (p: string, c: number) => value.get(`${p}|${c}`) ?? 0;
  const sum = (p: string) => cards.reduce((s, c) => s + Math.max(at(p, c.card_id), 0), 0);
  const max = Math.max(...periods.map(sum), 1);
  const step = niceStep(max), top = Math.ceil(max / step) * step;
  const H = 220, L = 52, T = 20;
  const y = (v: number) => T + H - (v / top) * H;
  const slot = (w - L) / periods.length, bar = Math.min(24, slot * 0.6);
  const every = Math.ceil(52 / slot);
  const peak = periods.reduce((a, b) => (sum(b) > sum(a) ? b : a), periods[0]);

  return (
    <div className="chart" ref={box}>
      {cards.length > 1 && <Legend items={cards.map((c) => [c.card, colorOf(c.color)])} />}
      <div className="plot">
        <svg width={w} height={H + T + 26} role="group" aria-label="Bill amount by statement month and card">
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}><line x1={L} x2={w} y1={y(v)} y2={y(v)} className={v ? 'gridline' : 'baseline'} /><text x={L - 8} y={y(v) + 4} textAnchor="end">{v ? short(v) : '0'}</text></g>))}
          {periods.map((p, i) => {
            const x = L + slot * i + (slot - bar) / 2;
            const parts = cards.filter((c) => at(p, c.card_id) > 0);
            let base = 0;
            return (
              <g key={p} tabIndex={0} role="button" aria-label={`${month(p)}: ${money0(sum(p))}. Show transactions`} className="col" data-hot={hot === p ? '' : undefined}
                onPointerEnter={() => setHot(p)} onPointerLeave={() => setHot(null)} onFocus={() => setHot(p)} onBlur={() => setHot(null)}
                onClick={() => onPick(p)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(p); } }}>
                <rect x={L + slot * i} y={T} width={slot} height={H + 26} className="hit" />
                {parts.map((c, k) => {
                  const v = at(p, c.card_id), y1 = y(base + v), h = Math.max(y(base) - y1 - (k ? 2 : 0), 1), end = k === parts.length - 1;
                  base += v;
                  const r = end ? Math.min(4, h) : 0;
                  return <path key={c.card_id} fill={colorOf(c.color)} d={`M${x},${y1 + h}V${y1 + r}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}V${y1 + h}Z`} />;
                })}
                {(i % every === 0) && <text x={x + bar / 2} y={T + H + 18} textAnchor="middle">{monthShort(p)}</text>}
                {p === peak && <text x={Math.min(Math.max(x + bar / 2, L + 24), w - 24)} y={y(sum(p)) - 6} textAnchor="middle" className="strong">{short(sum(p))}</text>}
              </g>);
          })}
        </svg>
        {hot && (() => { const i = periods.indexOf(hot), cx = L + slot * (i + 0.5), left = cx > w / 2; return (
          <div className="tip" style={left ? { right: w - cx + bar } : { left: cx + bar }}>
            <span>{month(hot)}</span><strong>{money(cards.reduce((s, c) => s + at(hot, c.card_id), 0))}</strong>
            {cards.map((c) => at(hot, c.card_id) !== 0 && <div key={c.card_id}><i style={{ background: colorOf(c.color) }} /><b>{money0(at(hot, c.card_id))}</b> {c.card}</div>)}
          </div>); })()}
      </div>
    </div>);
}

export const Legend = ({ items }: { items: [string, string][] }) => <div className="legend">{items.map(([n, c]) => <span key={n}><i style={{ background: c }} />{n}</span>)}</div>;

/** Ranked bars; every bar carries its value, and links to the transactions behind it. */
export function RankBars({ rows }: { rows: { key: string; label: string; value: number; sub: string; to: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return <ul className="rank">{rows.map((r) => (
    <li key={r.key}><Link to={r.to} title={`${r.label}: ${money(r.value)}, ${r.sub}`}>
      <span className="name">{r.label}</span><span className="track"><i style={{ width: `${Math.max((r.value / max) * 100, 0.5)}%` }} /></span><span className="val">{money0(r.value)}</span><small>{r.sub}</small>
    </Link></li>))}</ul>;
}

/** Category by month; deeper blue means more spent. */
export function HeatTable({ rows, categories, link }: { rows: { period: string; category: string; net: number }[]; categories: string[]; link: (c: string, p: string) => string }) {
  const periods = [...new Set(rows.map((r) => r.period))].sort();
  const v = new Map(rows.map((r) => [`${r.category}|${r.period}`, r.net]));
  const sorted = rows.map((r) => r.net).filter((n) => n > 0).sort((a, b) => a - b);
  const cap = sorted[Math.floor(sorted.length * 0.95)] || 1; // one very large bill should not wash out the rest
  const cell = (n: number): ReactNode => (n ? money0(n) : <span className="muted">–</span>);
  return (
    <div className="scroll"><table className="heat">
      <thead><tr><th>Category</th>{periods.map((p) => <th key={p} className="right">{monthShort(p)}</th>)}<th className="right">Total</th></tr></thead>
      <tbody>{categories.map((c) => (
        <tr key={c}><th>{c}</th>{periods.map((p) => { const n = v.get(`${c}|${p}`) ?? 0; return (
          <td key={p} className="right" style={n > 0 ? { background: `color-mix(in srgb, var(--c1) ${Math.round(6 + Math.min(n / cap, 1) * 38)}%, transparent)` } : undefined}>{n ? <Link to={link(c, p)}>{cell(n)}</Link> : cell(0)}</td>); })}
          <td className="right"><b>{money0(periods.reduce((s, p) => s + (v.get(`${c}|${p}`) ?? 0), 0))}</b></td></tr>))}</tbody>
      <tfoot><tr><th>Total</th>{periods.map((p) => <td key={p} className="right"><b>{money0(rows.filter((r) => r.period === p).reduce((s, r) => s + r.net, 0))}</b></td>)}<td className="right"><b>{money0(rows.reduce((s, r) => s + r.net, 0))}</b></td></tr></tfoot>
    </table></div>);
}
