import { useState } from 'react';
import { post } from './api.ts';
import type { Me } from './App.tsx';
import { Field, Form, getTheme, setTheme, type Theme, useUi } from './ui.tsx';

export function Settings({ me, signedOut }: { me: Me; signedOut: () => void }) {
  const { toast, confirm } = useUi();
  const [theme, set] = useState<Theme>(getTheme());
  const [n, setN] = useState(0);
  return (
    <div className="page narrow">
      <header className="top"><h1>Settings</h1></header>
      <section className="card"><h2>Account</h2>
        <dl className="facts"><div><dt>Database</dt><dd>{me.database}</dd></div><div><dt>Login</dt><dd>{me.login}</dd></div></dl></section>
      <section className="card"><h2>Appearance</h2>
        <div className="seg" role="group" aria-label="Theme">{(['system', 'light', 'dark'] as const).map((t) => (
          <button key={t} aria-pressed={theme === t} onClick={() => { setTheme(t); set(t); }}>{t[0].toUpperCase() + t.slice(1)}</button>))}</div></section>
      <section className="card"><h2>Change password</h2>
        <Form key={n} submit="Change password" onSubmit={async (v) => {
          if (v.next !== v.again) throw new Error('The two new passwords are different');
          await post('/password', { current: v.current, next: v.next });
          setN(n + 1); toast('Password changed. Other devices were signed out.');
        }}>
          <input type="text" name="username" autoComplete="username" value={me.login} readOnly hidden />
          <Field label="Current password"><input name="current" type="password" autoComplete="current-password" required /></Field>
          <Field label="New password" hint="At least 10 characters"><input name="next" type="password" minLength={10} autoComplete="new-password" required /></Field>
          <Field label="Repeat new password"><input name="again" type="password" autoComplete="new-password" required /></Field>
        </Form></section>
      <section className="card"><h2>Sessions</h2><p className="muted">You are signed out after 12 hours without use.</p>
        <button onClick={() => confirm({ title: 'Sign out everywhere?', body: 'Every browser signed in to this database, including this one, is signed out.', action: 'Sign out everywhere', run: async () => { await post('/logout-all'); signedOut(); } })}>Sign out everywhere</button></section>
    </div>
  );
}
