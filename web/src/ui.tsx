import { type FormEvent, type ReactNode, createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Check, Clock, Minus, X } from 'lucide-react';

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const label = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} aria-labelledby={label} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header><h2 id={label}>{title}</h2><button type="button" className="icon" onClick={onClose} aria-label="Close"><X /></button></header>
      {children}
    </dialog>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={`field ${className ?? ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

/** A form that shows server errors and blocks double submits. */
export function Form({ onSubmit, children, submit, danger, extra, onCancel }: {
  onSubmit: (v: Record<string, string>) => Promise<unknown>; children: ReactNode; submit: string; danger?: boolean; extra?: ReactNode; onCancel?: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    setBusy(true); setError('');
    try { await onSubmit(values); } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={go} className="form">
      {children}
      {error && <ErrorNote text={error} />}
      <footer>{extra}<span className="grow" />
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
        <button className={danger ? 'danger' : 'primary'} disabled={busy}>{busy ? 'Working…' : submit}</button>
      </footer>
    </form>
  );
}

export const ErrorNote = ({ text }: { text: string }) => <p className="error" role="alert"><AlertCircle /> {text}</p>;
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children}</div>;
}
export function Loading({ error }: { error?: string }) {
  return error ? <ErrorNote text={error} /> : <p className="muted loading" role="status">Loading…</p>;
}

export function Status({ value }: { value: string }) {
  const Icon = value === 'paid' ? Check : value === 'overdue' ? AlertCircle : value === 'unpaid' ? Clock : Minus;
  return <span className={`status ${value.replace(' ', '-')}`}><Icon aria-hidden /> {value[0].toUpperCase() + value.slice(1)}</span>;
}

/* Toasts and confirmation, available anywhere through useUi() */
type Ask = { title: string; body: ReactNode; action: string; run: () => Promise<unknown> };
const Ctx = createContext<{ toast: (t: string) => void; confirm: (a: Ask) => void }>(null!);
export const useUi = () => useContext(Ctx);
export function UiProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const timer = useRef(0);
  const toast = useCallback((t: string) => { setMsg(t); clearTimeout(timer.current); timer.current = window.setTimeout(() => setMsg(''), 3500); }, []);
  const [value] = useState({ toast, confirm: setAsk });
  return (
    <Ctx.Provider value={value}>
      {children}
      {ask && <Modal title={ask.title} onClose={() => setAsk(null)}>
        <Form submit={ask.action} danger onCancel={() => setAsk(null)} onSubmit={async () => { await ask.run(); setAsk(null); }}><div>{ask.body}</div></Form>
      </Modal>}
      <div className="toast" role="status" data-show={msg ? '' : undefined}>{msg}</div>
    </Ctx.Provider>
  );
}

export type Theme = 'system' | 'light' | 'dark';
export const getTheme = () => (localStorage.getItem('pa-theme') as Theme) || 'system';
export function setTheme(t: Theme) {
  localStorage.setItem('pa-theme', t);
  if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
}
