import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileSpreadsheet } from 'lucide-react';
import { post } from '../../api.ts';
import { day, money, month, plural } from '../../format.ts';
import { ErrorNote, Status, useUi } from '../../ui.tsx';
import { useMeta } from './index.tsx';
import { base } from './types.ts';

type Found = { card: string; last4: string | null; period: string; computed: number; sheet_total: number | null; paid_on: string | null; paid_amount: number | null; count: number; left_out: number; exists: boolean };

export function Import() {
  const { reload } = useMeta();
  const { toast } = useUi();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(f: File, commit: boolean) {
    setBusy(true); setError('');
    try {
      const r = await post<Found[]>(`${base}/import${commit ? '?commit=1' : ''}`, new Blob([f]));
      if (commit) { await reload(); toast('Import finished'); navigate('/credit-card?range=all'); } else setFound(r);
    } catch (e) { setError((e as Error).message); setFound(null); } finally { setBusy(false); }
  }
  const fresh = found?.filter((s) => !s.exists) ?? [];
  return (
    <div className="page">
      <header className="top"><div><h1>Import workbook</h1><p className="muted">Reads the “Credit Card” sheet: cards side by side, one block per month. Nothing is saved until you confirm.</p></div></header>
      <label className="drop card" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) { setFile(f); void run(f, false); } }}>
        <FileSpreadsheet /><b>{file ? file.name : 'Choose an .xlsx file'}</b><span className="muted">or drop it here</span>
        <input type="file" accept=".xlsx" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setFile(f); void run(f, false); } }} />
      </label>
      {error && <ErrorNote text={error} />}
      {busy && <p className="muted" role="status">Working…</p>}
      {found && <section className="card flush">
        <div className="bar"><b>{plural(fresh.length, 'new statement')}, {plural(fresh.reduce((s, x) => s + x.count, 0), 'transaction')}</b><span className="grow" /><button className="primary" disabled={busy || !fresh.length} onClick={() => run(file!, true)}>Import</button></div>
        <div className="scroll"><table><thead><tr><th>Month</th><th>Card</th><th className="right">Transactions</th><th className="right">Amount due</th><th className="right">Total in sheet</th><th>Status</th></tr></thead>
          <tbody>{found.map((s) => <tr key={s.card + s.period} className={s.exists ? 'out' : ''}><td>{month(s.period)}</td><td>{s.card}</td><td className="right">{s.count}{s.left_out > 0 && <small>{s.left_out} not counted</small>}</td><td className="right">{money(s.computed)}</td><td className="right muted">{s.sheet_total === null ? '–' : money(s.sheet_total)}</td>
            <td>{s.exists ? 'Already in PA, skipped' : s.paid_on ? <><Status value="paid" /><small>{day(s.paid_on)}</small></> : <Status value={s.computed > 0 ? 'unpaid' : 'nothing due'} />}</td></tr>)}</tbody></table></div>
        <p className="muted pad">“Amount due” subtracts refunds and fuel waivers, so it can differ from the sheet’s total. A month is marked paid when the next one lists a payment of the same amount. EMI-converted purchases are kept but not counted.</p>
      </section>}
    </div>);
}
