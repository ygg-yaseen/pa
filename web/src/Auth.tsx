import { useEffect, useState } from 'react';
import { ArrowLeft, Database, Plus, Trash2 } from 'lucide-react';
import { get, post } from './api.ts';
import { day } from './format.ts';
import { Field, Form, Loading, Modal, useUi } from './ui.tsx';

type Db = { name: string; login: string; created_at: string; size: number };

export function Auth({ onDone }: { onDone: () => Promise<void> }) {
  const [status, setStatus] = useState<{ ready: boolean; hasDatabases: boolean } | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'login' | 'manager'>('login');
  const [master, setMaster] = useState('');
  const load = () => get<{ ready: boolean; hasDatabases: boolean }>('/status').then(setStatus, (e) => setError(e.message));
  useEffect(() => { void load(); }, []);

  let body;
  if (!status) body = <Loading error={error} />;
  else if (!status.ready) body = (
    <Form submit="Continue" onSubmit={async (v) => {
      if (v.master !== v.again) throw new Error('The two passwords are different');
      await post('/setup', { master: v.master });
      setMaster(v.master); setView('manager'); await load();
    }}>
      <h1>Set a master password</h1>
      <p className="muted">It protects the database manager, where databases are created and deleted. Your everyday sign-in is separate.</p>
      <Field label="Master password" hint="At least 10 characters"><input name="master" type="password" autoComplete="new-password" minLength={10} required autoFocus /></Field>
      <Field label="Repeat it"><input name="again" type="password" autoComplete="new-password" required /></Field>
    </Form>);
  else if (view === 'manager') body = <Manager master={master} setMaster={setMaster} onDone={onDone} back={() => { setMaster(''); setView('login'); void load(); }} />;
  else if (!status.hasDatabases) body = (
    <div className="form"><h1>Create your database</h1>
      <p className="muted">Each database belongs to one person and opens with one login.</p>
      <button className="primary" onClick={() => setView('manager')}>Open database manager</button></div>);
  else body = (
    <Form submit="Sign in" extra={<button type="button" className="link" onClick={() => setView('manager')}><Database /> Manage databases</button>}
      onSubmit={async (v) => { await post('/login', v); localStorage.setItem('pa-db', v.database); await onDone(); }}>
      <h1>Sign in to PA</h1>
      <Field label="Database"><input name="database" defaultValue={localStorage.getItem('pa-db') ?? ''} autoCapitalize="none" autoComplete="organization" spellCheck={false} required /></Field>
      <Field label="Login"><input name="login" autoCapitalize="none" autoComplete="username" spellCheck={false} required /></Field>
      <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
    </Form>);

  return <main className="solo"><img src="/icon.svg" alt="PA" width={44} height={44} /><section className="card">{body}</section></main>;
}

function Manager({ master, setMaster, back, onDone }: { master: string; setMaster: (m: string) => void; back: () => void; onDone: () => Promise<void> }) {
  const [list, setList] = useState<Db[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<Db | null>(null);
  const { toast } = useUi();
  const load = async (m: string) => { const l = await post<Db[]>('/databases/list', { master: m }); setList(l); if (!l.length) setCreating(true); };
  useEffect(() => { if (master) load(master).catch(() => setMaster('')); }, []); // eslint-disable-line

  if (!list) return (
    <Form submit="Open" onCancel={back} onSubmit={async (v) => { await load(v.master); setMaster(v.master); }}>
      <h1>Database manager</h1>
      <Field label="Master password"><input name="master" type="password" autoComplete="off" required autoFocus /></Field>
    </Form>);

  if (creating) return (
    <Form submit="Create database" onCancel={list.length ? () => setCreating(false) : back} onSubmit={async (v) => {
      if (v.password !== v.again) throw new Error('The two passwords are different');
      const name = v.name.trim().toLowerCase();
      await post('/databases', { master, name, login: v.login, password: v.password });
      localStorage.setItem('pa-db', name);
      await onDone();
    }}>
      <h1>New database</h1>
      <Field label="Database name" hint="Small letters, numbers and _"><input name="name" pattern="[A-Za-z][A-Za-z0-9_]{1,29}" autoCapitalize="none" autoComplete="off" spellCheck={false} required autoFocus /></Field>
      <Field label="Login" hint="The only login that will open this database"><input name="login" autoCapitalize="none" autoComplete="username" spellCheck={false} required /></Field>
      <Field label="Password" hint="At least 10 characters, different from the master password"><input name="password" type="password" minLength={10} autoComplete="new-password" required /></Field>
      <Field label="Repeat password"><input name="again" type="password" autoComplete="new-password" required /></Field>
    </Form>);

  return (
    <div className="form">
      <button className="link" onClick={back}><ArrowLeft /> Sign in</button>
      <h1>Databases</h1>
      {!list.length && <p className="muted">There are no databases yet.</p>}
      <ul className="rows">{list.map((d) => (
        <li key={d.name}><Database /><div className="grow"><b>{d.name}</b><small>{d.login} · {day(d.created_at.slice(0, 10))} · {(d.size / 1048576).toFixed(1)} MB</small></div>
          <button className="icon" aria-label={`Delete ${d.name}`} title="Delete" onClick={() => setRemoving(d)}><Trash2 /></button></li>))}
      </ul>
      <button className="primary" onClick={() => setCreating(true)}><Plus /> New database</button>
      {removing && <Modal title={`Delete “${removing.name}”?`} onClose={() => setRemoving(null)}>
        <Form danger submit="Delete for good" onCancel={() => setRemoving(null)} onSubmit={async (v) => {
          if (v.name !== removing.name) throw new Error('The name does not match');
          await post('/databases/delete', { master, name: removing.name, password: v.password });
          setRemoving(null); toast('Database deleted'); await load(master);
        }}>
          <p>Everything in it is erased and cannot be brought back.</p>
          <Field label={`Type ${removing.name} to confirm`}><input name="name" autoComplete="off" required /></Field>
          <Field label="Password of this database"><input name="password" type="password" autoComplete="off" required /></Field>
        </Form></Modal>}
    </div>);
}
