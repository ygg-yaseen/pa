import { Suspense, useCallback, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { LogOut, Settings as Gear, Store as StoreIcon } from 'lucide-react';
import { ApiError, get, post, whenSignedOut } from './api.ts';
import { screens } from './apps/registry.tsx';
import { Auth } from './Auth.tsx';
import { Settings } from './Settings.tsx';
import { Store } from './Store.tsx';
import { ErrorNote, Loading } from './ui.tsx';

export type AppInfo = { id: string; name: string; tagline: string; features: string[]; available: boolean; enabled: boolean; hasData: boolean };
export type Me = { database: string; login: string; apps: AppInfo[] };

export function App() {
  const [me, setMe] = useState<Me | null | undefined>();
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const refresh = useCallback(async () => {
    try { setMe(await get<Me>('/me')); setError(''); }
    catch (e) { if ((e as ApiError).status === 401) setMe(null); else setError((e as Error).message); }
  }, []);
  useEffect(() => { whenSignedOut(() => setMe(null)); void refresh(); }, [refresh]);

  if (error) return <main className="solo"><ErrorNote text={error} /><button onClick={refresh}>Try again</button></main>;
  if (me === undefined) return <main className="solo"><Loading /></main>;
  if (me === null) return <Auth onDone={async () => { await refresh(); navigate('/'); }} />;

  const on = me.apps.filter((a) => a.enabled && screens[a.id]);
  return (
    <div className="shell">
      <nav className="side" aria-label="Main">
        <Link to="/" className="brand"><img src="/icon.svg" alt="" width={30} height={30} /><b>PA</b></Link>
        {on.map((a) => { const I = screens[a.id].icon; return <NavLink key={a.id} to={`/${a.id}`}><I /><span>{a.name}</span></NavLink>; })}
        <span className="grow" />
        <NavLink to="/store"><StoreIcon /><span>App Store</span></NavLink>
        <NavLink to="/settings"><Gear /><span>Settings</span></NavLink>
        <button onClick={async () => { await post('/logout').catch(() => {}); setMe(null); }}><LogOut /><span>Sign out</span></button>
      </nav>
      <main>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Navigate to={on.length ? `/${on[0].id}` : '/store'} replace />} />
            <Route path="/store" element={<Store me={me} refresh={refresh} />} />
            <Route path="/settings" element={<Settings me={me} signedOut={() => setMe(null)} />} />
            {on.map((a) => { const S = screens[a.id].component; return <Route key={a.id} path={`/${a.id}/*`} element={<S />} />; })}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}
