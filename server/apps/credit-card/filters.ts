import { z } from 'zod';

const list = z.union([z.string(), z.array(z.string())]).transform((v) => (Array.isArray(v) ? v : [v]).filter(Boolean).slice(0, 100));
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const filterSchema = z.object({
  q: z.string().trim().max(100).optional(),
  card: list.transform((v) => v.map(Number)).pipe(z.array(z.number().int())).optional(),
  category: list.optional(),
  kind: list.pipe(z.array(z.enum(['debit', 'credit', 'payment']))).optional(),
  from: month.optional(), to: month.optional(),       // statement months
  dateFrom: z.iso.date().optional(), dateTo: z.iso.date().optional(),
  min: z.coerce.number().optional(), max: z.coerce.number().optional(),
  counted: z.enum(['1', '0']).optional(),
  merchant: z.string().max(200).optional(), location: z.string().max(200).optional(),
});
export type Filter = z.infer<typeof filterSchema>;

export function where(f: Filter): { sql: string; values: unknown[] } {
  const values: unknown[] = [];
  const parts: string[] = [];
  const add = (sql: string, v: unknown) => { values.push(v); parts.push(sql.replaceAll('?', `$${values.length}`)); };
  // every word must appear somewhere in the row
  for (const w of f.q?.split(/\s+/).filter(Boolean) ?? []) {
    add(`concat_ws(' ', merchant, location, category, bank_category, card, reference, note, amount::text) ilike ?`, `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  }
  if (f.card?.length) add('card_id = any(?)', f.card);
  if (f.category?.length) add('category = any(?)', f.category);
  if (f.kind?.length) add('kind = any(?)', f.kind);
  if (f.from) add('period >= ?', `${f.from}-01`);
  if (f.to) add('period <= ?', `${f.to}-01`);
  if (f.dateFrom) add('date >= ?', f.dateFrom);
  if (f.dateTo) add('date <= ?', f.dateTo);
  if (f.min !== undefined) add('amount >= ?', f.min);
  if (f.max !== undefined) add('amount <= ?', f.max);
  if (f.counted) add('counted = ?', f.counted === '1');
  if (f.merchant !== undefined) add('merchant_key = ?', f.merchant);
  if (f.location !== undefined) add(`upper(coalesce(location,'')) = ?`, f.location);
  return { sql: parts.length ? `where ${parts.join(' and ')}` : '', values };
}

export const groupBy = {
  card: { key: 'card_id::text', label: 'min(card)' },
  period: { key: `to_char(period,'YYYY-MM')`, label: `to_char(min(period),'YYYY-MM')` },
  category: { key: 'category', label: 'min(category)' },
  merchant: { key: 'merchant_key', label: 'min(merchant_key)' },
  kind: { key: 'kind', label: 'min(kind)' },
  location: { key: `upper(coalesce(location,''))`, label: `upper(coalesce(min(location),''))` },
} as const;
