import ExcelJS from 'exceljs';
import { HttpError } from '../../http.ts';
import { type Cell, monthIndex, parseDate, parseRow, type Row, settle, total } from './parse.ts';

export type ImportStatement = {
  card: string; last4: string | null; period: string; rows: Row[];
  computed: number; sheet_total: number | null; paid_on: string | null; paid_amount: number | null;
};

const plain = (v: ExcelJS.CellValue): Cell => {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v !== 'object' || v instanceof Date) return v;
  if ('richText' in v) return v.richText.map((t) => t.text).join('');
  if ('result' in v) return plain(v.result as ExcelJS.CellValue);
  if ('text' in v) return String(v.text);
  return null;
};
const colNumber = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

function refs(formula: string) {
  const out: [col: number, row: number][] = [];
  for (const m of formula.matchAll(/\$?([A-Z]{1,2})\$?(\d+)(?::\$?([A-Z]{1,2})\$?(\d+))?/g)) {
    const c1 = colNumber(m[1]), c2 = m[3] ? colNumber(m[3]) : c1, r2 = m[4] ? +m[4] : +m[2];
    for (let c = c1; c <= c2; c++) for (let r = +m[2]; r <= r2 && r < +m[2] + 5000; r++) out.push([c, r]);
  }
  return out;
}

/**
 * Reads the "Credit Card" sheet: cards side by side (row 1 headings, row 2 names),
 * with a row naming the month above each month's transactions.
 */
export async function parseWorkbook(data: Buffer): Promise<ImportStatement[]> {
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(data as unknown as ExcelJS.Buffer); } catch { throw new HttpError(400, 'This is not a readable .xlsx file'); }
  const sheet = book.worksheets.find((s) => /credit\s*card/i.test(s.name));
  if (!sheet) throw new HttpError(400, 'No sheet named "Credit Card" in this file');

  const read = (r: number, c: number) => {
    const cell = sheet.getCell(r, c);
    return cell.isMerged && cell.master !== cell ? null : cell.value;
  };
  const width = Math.min(sheet.columnCount, 200);
  const starts: number[] = [];
  for (let c = 1; c <= width; c++) if (/^date$/i.test(String(plain(read(1, c)) ?? '').trim()) && plain(read(2, c))) starts.push(c);
  if (!starts.length) throw new HttpError(400, 'Could not find any cards: expected "Date" headings in row 1 and card names in row 2');

  // A month heading may sit in any card's first column.
  const sections: { month: number; from: number; to: number }[] = [];
  const last = Math.min(sheet.rowCount, 20_000);
  for (let r = 3; r <= last; r++) {
    const month = starts.map((c) => plain(read(r, c))).map((v) => (typeof v === 'string' ? monthIndex(v) : -1)).find((m) => m >= 0);
    if (month === undefined) continue;
    if (sections.length) sections.at(-1)!.to = r - 1;
    sections.push({ month, from: r + 1, to: last });
  }

  const out: ImportStatement[] = [];
  for (const sec of sections) {
    const parsed: { title: string; rows: Row[]; sheetTotal: number | null }[] = [];
    let latest = '';
    starts.forEach((start, k) => {
      const end = (starts[k + 1] ?? width + 2) - 2; // the column before the next card is spare
      const rows: (Row & { col: number; r: number })[] = [];
      const included = new Set<number>();
      let sheetTotal: number | null = null;
      const formulas: string[] = [];
      for (let r = sec.from; r <= sec.to; r++) {
        const values = Array.from({ length: end - start + 1 }, (_, i) => read(r, start + i));
        const isFormula = (v: ExcelJS.CellValue) => typeof v === 'object' && v !== null && ('formula' in v || 'sharedFormula' in v);
        const row = parseDate(plain(values[0])) ? parseRow(values.map((v) => (isFormula(v) ? null : plain(v)))) : null;
        if (row) {
          const side = start > 1 ? read(r, start - 1) : null;
          if (typeof side === 'string' && side.trim()) row.note = [row.note, side.trim()].filter(Boolean).join('; ');
          rows.push({ ...row, r });
        }
        for (let c = start; c <= end + 1; c++) {
          const v = read(r, c);
          if (isFormula(v) && typeof plain(v) === 'number' && plain(v)) {
            formulas.push(sheet.getCell(r, c).formula);
            if (c <= end) sheetTotal = plain(v) as number;
          } else if (typeof v === 'number' && c <= end && (!row || c - start > row.col + 1)) sheetTotal = v;
        }
      }
      if (!rows.length) return;
      const amountCol = new Map(rows.map((x) => [x.r, start + x.col]));
      for (const f of formulas) for (const [c, r] of refs(f)) if (amountCol.get(r) === c) included.add(r);
      // The owner's total formula says which purchases belong to the bill.
      if (included.size) for (const x of rows) if (x.kind === 'debit' && !included.has(x.r)) x.counted = false;
      const list = rows.map(({ col: _c, r: _r, ...row }) => row);
      settle(list);
      for (const x of list) if (x.date > latest) latest = x.date;
      parsed.push({ title: String(plain(read(2, start))).trim(), rows: list, sheetTotal });
    });
    if (!latest) continue;
    // Headings carry no year: take the one that puts the month closest to the newest transaction.
    const [ly, lm] = latest.split('-').map(Number);
    const year = [ly - 1, ly, ly + 1].sort((a, b) => Math.abs((a - ly) * 12 + sec.month + 1 - lm) - Math.abs((b - ly) * 12 + sec.month + 1 - lm))[0];
    const period = `${year}-${String(sec.month + 1).padStart(2, '0')}-01`;
    for (const p of parsed) {
      const m = /^(.*?)\s*-\s*(\d{4})$/.exec(p.title);
      out.push({ card: m?.[1] ?? p.title, last4: m?.[2] ?? null, period, rows: p.rows, computed: total(p.rows), sheet_total: p.sheetTotal, paid_on: null, paid_amount: null });
    }
  }

  // A payment listed on one statement settles the card's previous one.
  for (const s of out) {
    const prev = out.filter((x) => x.card === s.card && x.period < s.period).sort((a, b) => b.period.localeCompare(a.period))[0];
    const pay = prev && s.rows.find((r) => r.kind === 'payment' && Math.abs(r.amount - prev.computed) <= 2);
    if (pay) { prev.paid_on = pay.date; prev.paid_amount = pay.amount; }
  }
  return out;
}
