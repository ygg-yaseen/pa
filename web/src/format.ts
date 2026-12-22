const full = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const money = (n: number) => full.format(n || 0);
export const money0 = (n: number) => whole.format(Math.round(n) || 0);
export function short(n: number) {
  const a = Math.abs(n);
  const f = (v: number, s: string) => `₹${Number(v.toFixed(1))}${s}`;
  return a >= 1e7 ? f(n / 1e7, 'Cr') : a >= 1e5 ? f(n / 1e5, 'L') : a >= 1e4 ? f(n / 1e3, 'K') : money0(n);
}
const utc = (s: string, o: Intl.DateTimeFormatOptions) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', ...o });
export const day = (s: string | null) => (s ? utc(s, { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
export const month = (p: string) => utc(`${p}-01`, { month: 'long', year: 'numeric' });
export const monthShort = (p: string) => `${utc(`${p}-01`, { month: 'short' })} ’${p.slice(2, 4)}`;
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const thisMonth = () => today().slice(0, 7);
/** Leaves the year out when it is this year. */
export const dayShort = (s: string) => (s.slice(0, 4) === today().slice(0, 4) ? utc(s, { day: 'numeric', month: 'short' }) : day(s));
export function addMonths(p: string, n: number) {
  const [y, m] = p.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
export const plural = (n: number, w: string) => `${n.toLocaleString('en-IN')} ${w}${n === 1 ? '' : 's'}`;
