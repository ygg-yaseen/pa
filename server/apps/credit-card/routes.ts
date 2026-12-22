import express, { type Request, Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { transaction } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { categories } from './categories.ts';
import { dashboard } from './dashboard.ts';
import { filterSchema, groupBy, where } from './filters.ts';
import { parseText } from './parse.ts';
import { parseWorkbook } from './workbook.ts';

export const router = Router();

const text = (max = 200) => z.string().trim().max(max).nullish().transform((v) => v || null);
const date = z.iso.date('Enter a valid date');
const optDate = z.union([date, z.literal('')]).nullish().transform((v) => v || null);
const money = z.number('Enter an amount').min(0, 'Amount cannot be negative').max(1e11);
const day = z.number().int().min(1).max(31).nullish().transform((v) => v ?? null);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month').transform((v) => `${v}-01`);

const cardBody = z.object({
  name: z.string().trim().min(1, 'Give the card a name').max(60),
  bank: text(60), network: text(30),
  last4: z.union([z.string().regex(/^\d{4}$/, 'Last 4 digits only'), z.literal('')]).nullish().transform((v) => v || null),
  credit_limit: money.nullish().transform((v) => v ?? null),
  billing_day: day, due_day: day,
  color: z.number().int().min(1).max(8).nullish().transform((v) => v ?? null),
  notes: text(1000), archived: z.boolean().default(false),
}).strict();

const txBody = z.object({
  date, time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).nullish().transform((v) => v ?? null),
  merchant: z.string().trim().min(1, 'Enter a description').max(200),
  location: text(100), category: z.string().trim().min(1).max(60), bank_category: text(60),
  amount: money, kind: z.enum(['debit', 'credit', 'payment']), counted: z.boolean().default(true),
  reference: text(100), note: text(500),
}).strict();
type Tx = z.infer<typeof txBody>;

const statementBody = z.object({
  statement_date: optDate, due_date: optDate,
  amount_override: z.number().max(1e11).nullish().transform((v) => v ?? null),
  min_due: money.nullish().transform((v) => v ?? null),
  paid_on: optDate, paid_amount: money.nullish().transform((v) => v ?? null),
  notes: text(1000),
}).strict();

const ref = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(404, 'Not found');
  return n;
};
const found = <T>(row: T | undefined): T => { if (!row) throw new HttpError(404, 'Not found'); return row; };

/** Column names always come from the schemas above, never from the request. */
async function update(db: Pool, table: string, rowId: number, values: Record<string, unknown>) {
  const keys = Object.keys(values);
  if (!keys.length) throw new HttpError(400, 'Nothing to change');
  const { rowCount } = await db.query(
    `update ${table} set ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')} where id=$1`, [rowId, ...Object.values(values)]);
  if (!rowCount) throw new HttpError(404, 'Not found');
}
/** Validate only the fields that were sent, without defaults filling in the rest. */
function partial<S extends z.ZodRawShape>(schema: z.ZodObject<S>, body: unknown): Record<string, unknown> {
  const sent = Object.keys((body ?? {}) as object);
  return Object.fromEntries(Object.entries(schema.partial().parse(body)).filter(([k]) => sent.includes(k)));
}

async function insertRows(c: PoolClient, statement: number, rows: Tx[]) {
  if (!rows.length) return;
  await c.query(
    `insert into cc_transaction(statement_id,date,time,merchant,location,category,bank_category,amount,kind,counted,reference,note)
     select $1, x.* from jsonb_to_recordset($2) as x(date date, time time, merchant text, location text, category text,
       bank_category text, amount numeric, kind text, counted boolean, reference text, note text)`,
    [statement, JSON.stringify(rows)]);
}

/* ---------- cards ---------- */

router.get('/meta', async (req, res) => {
  const [cards, used, years] = await Promise.all([
    req.db.query('select id, name, last4, color, archived, billing_day, due_day from cc_card order by archived, id'),
    req.db.query('select distinct category from cc_transaction'),
    req.db.query(`select to_char(min(period),'YYYY-MM') first, to_char(max(period),'YYYY-MM') last from cc_statement`),
  ]);
  const extra = used.rows.map((r) => r.category).filter((c) => !categories.includes(c)).sort();
  res.json({ cards: cards.rows, categories: [...categories, ...extra], range: years.rows[0] });
});

router.get('/cards', async (req, res) => {
  const { rows } = await req.db.query(`
    select c.*, coalesce(b.outstanding,0) outstanding, coalesce(b.statements,0) statements, coalesce(t.spent,0) spent
    from cc_card c
    left join (select card_id, count(*) statements, sum(amount) filter (where status in ('unpaid','overdue')) outstanding from cc_bill group by 1) b on b.card_id=c.id
    left join (select card_id, sum(net) spent from cc_tx group by 1) t on t.card_id=c.id
    order by c.archived, c.id`);
  res.json(rows);
});

async function freeColor(c: Pool | PoolClient): Promise<number | null> {
  const { rows } = await c.query('select n from generate_series(1,8) n where n not in (select color from cc_card where color is not null) order by n limit 1');
  return rows[0]?.n ?? null; // a ninth card is shown in grey rather than sharing a colour
}

router.post('/cards', async (req, res) => {
  const b = cardBody.parse(req.body);
  b.color ??= await freeColor(req.db);
  const keys = Object.keys(b);
  const { rows } = await req.db.query(
    `insert into cc_card(${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(b));
  res.status(201).json(rows[0]);
});
router.patch('/cards/:id', async (req, res) => {
  await update(req.db, 'cc_card', ref(req), partial(cardBody, req.body));
  res.json({ ok: true });
});
router.delete('/cards/:id', async (req, res) => {
  const r = await req.db.query('delete from cc_card where id=$1', [ref(req)]);
  found(r.rowCount || undefined);
  res.json({ ok: true });
});

/* ---------- statements ---------- */

router.get('/statements', async (req, res) => {
  const { rows } = await req.db.query(`select *, to_char(period,'YYYY-MM') as period from cc_bill order by cc_bill.period desc, card_id`);
  res.json(rows);
});

router.post('/statements', async (req, res) => {
  const b = z.object({ card_id: z.number().int('Choose a card'), period }).parse(req.body);
  const { rows: [card] } = await req.db.query('select billing_day, due_day from cc_card where id=$1', [b.card_id]);
  found(card);
  const on = (dayOfMonth: number, addMonths = 0) => {
    const [y, m] = b.period.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m + addMonths, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + addMonths, Math.min(dayOfMonth, lastDay))).toISOString().slice(0, 10);
  };
  const billed = card.billing_day ? on(card.billing_day) : null;
  const due = card.due_day ? on(card.due_day, card.billing_day && card.due_day <= card.billing_day ? 1 : 0) : null;
  const { rows } = await req.db.query(
    'insert into cc_statement(card_id,period,statement_date,due_date) values ($1,$2,$3,$4) on conflict do nothing returning id', [b.card_id, b.period, billed, due]);
  if (!rows[0]) throw new HttpError(409, 'This card already has a statement for that month');
  res.status(201).json(rows[0]);
});

router.get('/statements/:id', async (req, res) => {
  const [s, t] = await Promise.all([
    req.db.query(`select *, to_char(period,'YYYY-MM') as period from cc_bill where id=$1`, [ref(req)]),
    req.db.query('select * from cc_tx where statement_id=$1 order by date, id', [ref(req)]),
  ]);
  res.json({ ...found(s.rows[0]), transactions: t.rows });
});

router.patch('/statements/:id', async (req, res) => {
  const b = partial(statementBody, req.body);
  if (b.paid_on === null) b.paid_amount = null; // unpaid again
  else if (b.paid_on && b.paid_amount == null) {
    const { rows } = await req.db.query('select greatest(amount,0) amount from cc_bill where id=$1', [ref(req)]);
    b.paid_amount = found(rows[0]).amount;
  }
  await update(req.db, 'cc_statement', ref(req), b);
  res.json({ ok: true });
});
router.delete('/statements/:id', async (req, res) => {
  const r = await req.db.query('delete from cc_statement where id=$1', [ref(req)]);
  found(r.rowCount || undefined);
  res.json({ ok: true });
});

router.post('/statements/:id/transactions', async (req, res) => {
  const rows = z.array(txBody).min(1).max(2000).parse(req.body);
  await transaction(req.db, async (c) => {
    const { rowCount } = await c.query('select 1 from cc_statement where id=$1 for share', [ref(req)]);
    if (!rowCount) throw new HttpError(404, 'Not found');
    await insertRows(c, ref(req), rows);
  });
  res.status(201).json({ added: rows.length });
});

/** Turns pasted rows into transactions for review; saves nothing. */
router.post('/parse', (req, res) => {
  const b = z.object({ text: z.string().max(500_000) }).parse(req.body);
  res.json(parseText(b.text));
});

/* ---------- transactions ---------- */

const sorts: Record<string, string> = { date: 'date', amount: 'amount', merchant: 'merchant_key', category: 'category', card: 'card' };

router.get('/transactions', async (req, res) => {
  const f = where(filterSchema.parse(req.query));
  const p = z.object({
    sort: z.enum(['date', 'amount', 'merchant', 'category', 'card']).default('date'), dir: z.enum(['asc', 'desc']).default('desc'),
    page: z.coerce.number().int().min(1).max(100_000).default(1), size: z.coerce.number().int().min(1).max(500).default(50),
  }).parse(req.query);
  const [list, sum] = await Promise.all([
    req.db.query(`select *, to_char(period,'YYYY-MM') as period from cc_tx ${f.sql} order by ${sorts[p.sort]} ${p.dir}, id ${p.dir} limit ${p.size} offset ${(p.page - 1) * p.size}`, f.values),
    req.db.query(`select count(*) count, coalesce(sum(net),0) net,
      coalesce(sum(amount) filter (where kind='debit' and counted),0) debits, coalesce(sum(amount) filter (where kind='credit' and counted),0) credits,
      coalesce(sum(amount) filter (where kind='payment'),0) payments from cc_tx ${f.sql}`, f.values),
  ]);
  res.json({ rows: list.rows, ...sum.rows[0] });
});

router.get('/transactions/groups', async (req, res) => {
  const by = z.object({ by: z.enum(['card', 'period', 'category', 'merchant', 'kind', 'location']) }).parse(req.query).by;
  const g = groupBy[by];
  const f = where(filterSchema.parse(req.query));
  const { rows } = await req.db.query(
    `select ${g.key} as key, ${g.label} as label, count(*) count, sum(net) net, sum(amount) gross, min(date) first, max(date) last
     from cc_tx ${f.sql} group by 1 order by ${by === 'period' ? '1 desc' : 'sum(net) desc, 1'} limit 1000`, f.values);
  res.json(rows);
});

router.get('/transactions/export', async (req, res) => {
  const f = where(filterSchema.parse(req.query));
  const cols = ['date', 'time', 'card', 'statement', 'merchant', 'location', 'category', 'bank_category', 'amount', 'kind', 'counted', 'reference', 'note'];
  const { rows } = await req.db.query(`select *, to_char(period,'YYYY-MM') as statement from cc_tx ${f.sql} order by date, id`, f.values);
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheets running text as a formula
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="transactions.csv"' });
  res.send('\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((k) => cell(r[k])).join(','))].join('\r\n'));
});

router.patch('/transactions/:id', async (req, res) => {
  await update(req.db, 'cc_transaction', ref(req), partial(txBody, req.body));
  res.json({ ok: true });
});

const ids = z.array(z.number().int().positive()).min(1).max(5000);
router.post('/transactions/bulk', async (req, res) => {
  const b = z.discriminatedUnion('action', [
    z.object({ action: z.literal('delete'), ids }),
    z.object({ action: z.literal('category'), ids, category: z.string().trim().min(1).max(60) }),
    z.object({ action: z.literal('counted'), ids, counted: z.boolean() }),
  ]).parse(req.body);
  const r = b.action === 'delete' ? await req.db.query('delete from cc_transaction where id = any($1)', [b.ids])
    : b.action === 'category' ? await req.db.query('update cc_transaction set category=$2 where id = any($1)', [b.ids, b.category])
    : await req.db.query('update cc_transaction set counted=$2 where id = any($1)', [b.ids, b.counted]);
  res.json({ changed: r.rowCount });
});

/* ---------- dashboard ---------- */

router.get('/dashboard', async (req, res) => { res.json(await dashboard(req.db, filterSchema.parse(req.query))); });

/* ---------- workbook import ---------- */

router.post('/import', express.raw({ type: 'application/octet-stream', limit: '15mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Choose an .xlsx file');
  const parsed = await parseWorkbook(req.body);
  const { rows: have } = await req.db.query(`select lower(card) || to_char(period,'YYYY-MM-DD') k from cc_bill`);
  const existing = new Set(have.map((r) => r.k));
  const list = parsed.map((s) => ({ ...s, exists: existing.has(s.card.toLowerCase() + s.period) }));

  if (req.query.commit === '1') {
    await transaction(req.db, async (c) => {
      for (const s of list) {
        if (s.exists) continue; // importing again never duplicates or overwrites a month
        let { rows: [card] } = await c.query('select id from cc_card where lower(name)=lower($1)', [s.card]);
        if (!card) ({ rows: [card] } = await c.query('insert into cc_card(name,last4,color) values ($1,$2,$3) returning id', [s.card, s.last4, await freeColor(c)]));
        const { rows: [st] } = await c.query(
          'insert into cc_statement(card_id,period,paid_on,paid_amount) values ($1,$2,$3,$4) returning id', [card.id, s.period, s.paid_on, s.paid_amount]);
        await insertRows(c, st.id, s.rows);
      }
    });
  }
  res.json(list.map(({ rows, ...s }) => ({ ...s, period: s.period.slice(0, 7), count: rows.length, left_out: rows.filter((r) => !r.counted).length })));
});
