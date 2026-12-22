import { useNavigate } from 'react-router-dom';
import { Box, Check } from 'lucide-react';
import { post } from './api.ts';
import type { AppInfo, Me } from './App.tsx';
import { screens, soonIcons } from './apps/registry.tsx';
import { useUi } from './ui.tsx';

export function Store({ me, refresh }: { me: Me; refresh: () => Promise<void> }) {
  const navigate = useNavigate();
  const { toast, confirm } = useUi();
  const ready = me.apps.filter((a) => a.available);
  const soon = me.apps.filter((a) => !a.available);

  async function enable(a: AppInfo) {
    try { await post(`/apps/${a.id}/enable`); await refresh(); toast(`${a.name} is on`); navigate(`/${a.id}`); }
    catch (e) { toast((e as Error).message); }
  }
  const disable = (a: AppInfo) => confirm({
    title: `Turn off ${a.name}?`, action: 'Turn off', body: 'It leaves your menu. Its data is kept and comes back when you turn it on again.',
    run: async () => { await post(`/apps/${a.id}/disable`); await refresh(); },
  });
  return (
    <div className="page">
      <header className="top"><div><h1>App Store</h1><p className="muted">Turn on the apps you want. Each keeps its records in your database.</p></div></header>
      <div className="store">
        {ready.map((a) => { const I = screens[a.id]?.icon ?? Box; return (
          <article key={a.id} className="card app">
            <span className="app-icon"><I /></span>
            <div className="grow"><h2>{a.name}</h2><p className="muted">{a.tagline}</p>
              <ul>{a.features.map((f) => <li key={f}><Check aria-hidden /> {f}</li>)}</ul></div>
            <div className="actions">{a.enabled
              ? <><button className="primary" onClick={() => navigate(`/${a.id}`)}>Open</button><button onClick={() => disable(a)}>Turn off</button></>
              : <button className="primary" onClick={() => enable(a)}>{a.hasData ? 'Turn on again' : 'Enable'}</button>}</div>
          </article>); })}
      </div>
      <h2 className="section">Coming later</h2>
      <div className="store soon">{soon.map((a) => { const I = soonIcons[a.id] ?? Box; return (
        <article key={a.id} className="card app"><span className="app-icon"><I /></span><div><h3>{a.name}</h3><p className="muted">{a.tagline}</p></div></article>); })}</div>
    </div>
  );
}
