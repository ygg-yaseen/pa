import { categorize, isBankCategory } from './categories.ts';

export type Kind = 'debit' | 'credit' | 'payment';
export type Row = {
  date: string; time: string | null; merchant: string; location: string | null; category: string; bank_category: string | null;
  amount: number; kind: Kind; counted: boolean; reference: string | null; note: string | null;
};
export type Cell = string | number | Date | null | undefined;

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export const monthIndex = (s: string) => MONTHS.indexOf(s.trim().toLowerCase());

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1990 && y < 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

/** Indian order (day first) for numeric dates. */
export function parseDate(v: Cell): string | null {
  if (v instanceof Date) return v.getUTCFullYear() < 1990 || isNaN(+v) ? null : v.toISOString().slice(0, 10);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:[ ,|].*)?$/.exec(s);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[ -]([a-z]{3,9})[ ,'-]*(\d{2}|\d{4})$/i.exec(s);
  if (m) {
    const i = MONTHS.findIndex((x) => x.startsWith(m![2].toLowerCase()));
    return i < 0 ? null : iso(+m[3], i + 1, +m[1]);
  }
  return null;
}

const TYPE = /^(dr|cr|debit|credit|adjust\.?|monthly emi|tax|payment|refund|debit \(tax\))\.?$/i;
const AMOUNT = /^([+-]?)\s*(?:₹|rs\.?|inr)?\s*([+-]?)((?:\d{1,3}(?:,\d{2,3})+|\d{1,9})(?:\.\d{1,2})?)\s*(dr|cr|debit|credit)?\.?$/i;

function parseAmount(v: Cell): { value: number; type: string | null; decimal: boolean } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { value: v, type: null, decimal: true } : null;
  if (typeof v !== 'string') return null;
  const m = AMOUNT.exec(v.trim());
  if (!m || /^0\d/.test(m[3])) return null;
  const n = Number(m[3].replaceAll(',', ''));
  return { value: m[1] === '-' || m[2] === '-' ? -n : n, type: m[4] ?? null, decimal: /[.,]/.test(m[3]) };
}

const PAYMENT = /payment received|\bcc payment\b|bbps payment|payment\s*-?\s*thank|autopay/i;
const CREDIT = /surcharge waiver|cashback|refund|reversal|conversion into emi|offuscredit/i;
const clean = (v: Cell) => (typeof v === 'string' && !/^[\s—–-]*$/.test(v) ? v.trim().replace(/\s+/g, ' ') : null);

/**
 * Reads one row by what each cell looks like rather than by column position,
 * because the columns differ between cards and from month to month.
 * `col` is the index of the amount cell.
 */
export function parseRow(cells: Cell[]): (Row & { col: number }) | null {
  const at = cells.findIndex((c) => parseDate(c));
  if (at < 0) return null;
  const date = parseDate(cells[at])!;
  const texts: string[] = [];
  const amounts: { i: number; a: NonNullable<ReturnType<typeof parseAmount>>; num: boolean }[] = [];
  let type: string | null = null;
  let time: string | null = null;
  for (let i = at + 1; i < cells.length; i++) {
    const c = cells[i];
    if (c instanceof Date) { // time-only cells arrive as dates in 1899
      if (c.getUTCFullYear() < 1990 && +c % 86_400_000) time = c.toISOString().slice(11, 19);
      continue;
    }
    const a = parseAmount(c);
    const t = clean(c);
    if (a) amounts.push({ i, a, num: typeof c === 'number' });
    else if (!t || parseDate(t)) continue;
    else if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) time = t;
    else if (texts.length && !type && TYPE.test(t) && !(isBankCategory(t) && !amounts.length)) type = t.toLowerCase();
    else texts.push(t);
  }
  const pick = amounts.find((x) => x.num) ?? amounts.find((x) => x.a.type) ?? amounts.find((x) => x.a.decimal) ?? amounts[0];
  if (!pick || !texts.length) return null;

  let merchant = texts.shift()!;
  let location: string | null = null;
  let bank_category: string | null = null;
  let reference: string | null = null;
  const notes: string[] = [];
  for (const t of texts) {
    if (!bank_category && isBankCategory(t)) bank_category = t;
    else if (!reference && /^ref#|\d{8,}/i.test(t)) reference = t.replace(/^ref#\s*/i, '');
    else if (!location && !/\d/.test(t) && t.length < 40 && !/emi credit/i.test(t)) location = t;
    else notes.push(t);
  }
  // "NAME, CITY" and "NAME CITY IN" forms used by some statements
  if (!location && !/\bemi\b.*(prin|int)\b/i.test(merchant)) {
    const m = /^(.{3,}?),\s*([a-z][a-z .()]{2,})$/i.exec(merchant) ?? /^(.{3,}) ([A-Z]{3,}) IN(?= \(|$)/i.exec(merchant);
    if (m) { location = m[2].trim(); merchant = (m[1] + merchant.slice(m[0].length)).trim(); }
  }

  const word = type ?? pick.a.type?.toLowerCase() ?? null;
  let kind: Kind;
  if (PAYMENT.test(merchant) && !/^(dr|debit)/.test(word ?? '')) kind = 'payment';
  else if (word === 'payment') kind = 'payment';
  else if (word && /^(cr|credit|adjust|refund)/.test(word)) kind = 'credit';
  else if (word) kind = 'debit';
  else kind = pick.a.value < 0 || CREDIT.test(merchant) ? 'credit' : 'debit';

  return {
    date, time, merchant: merchant.slice(0, 200), location, bank_category, category: categorize(merchant, bank_category, kind),
    amount: Math.round(Math.abs(pick.a.value) * 100) / 100, kind, counted: true, reference, note: notes.join('; ') || null, col: pick.i,
  };
}

/** Splits pasted spreadsheet cells (tabs) or CSV text into rows. */
export function splitText(text: string): string[][] {
  const sep = text.includes('\t') ? '\t' : text.split('\n', 1)[0].split(';').length > 2 ? ';' : ',';
  const out: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) { out.at(-1)!.push(cell); cell = ''; }
    else if (ch === '\n') { out.at(-1)!.push(cell.replace(/\r$/, '')); cell = ''; out.push([]); }
    else cell += ch;
  }
  out.at(-1)!.push(cell);
  return out.filter((r) => r.some((c) => c.trim()));
}

export function parseText(text: string) {
  const rows: Row[] = [];
  const skipped: string[] = [];
  for (const cells of splitText(text)) {
    const r = parseRow(cells);
    if (r) { const { col: _col, ...row } = r; rows.push(row); } else skipped.push(cells.join(' ').trim().slice(0, 120));
  }
  settle(rows);
  return { rows, skipped };
}

/** Decide which rows are not part of the amount due. */
export function settle(rows: Row[]) {
  const cents = (n: number) => Math.round(n * 100);
  const credits = rows.filter((r) => r.kind === 'credit' && r.counted);
  // A purchase moved to EMI appears with credits that cancel it; neither side is spending.
  const emiCredits = credits.filter((r) => /emi|manufacturer cashback/i.test(r.merchant));
  for (const d of rows) if (d.kind === 'debit' && d.counted) cancel(d, emiCredits);
  // "FP EMI" instalments already include the interest that is listed again below them.
  if (rows.some((r) => /^FP EMI/i.test(r.merchant))) for (const r of rows) if (/^interest on emi/i.test(r.merchant)) r.counted = false;
  // Rows the owner left out by hand: leave out the refund that matches too.
  for (const d of rows) if (d.kind === 'debit' && !d.counted) cancel(d, credits);

  function cancel(d: Row, pool: Row[]) {
    const open = pool.filter((c) => c.counted);
    const one = open.find((c) => cents(c.amount) === cents(d.amount));
    if (one) { d.counted = one.counted = false; return; }
    for (const a of open) for (const b of open) {
      if (a !== b && cents(a.amount) + cents(b.amount) === cents(d.amount)) { d.counted = a.counted = b.counted = false; return; }
    }
  }
}

export const total = (rows: Row[]) =>
  Math.round(rows.reduce((s, r) => s + (!r.counted || r.kind === 'payment' ? 0 : r.kind === 'debit' ? r.amount : -r.amount), 0) * 100) / 100;
