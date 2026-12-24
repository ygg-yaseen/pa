import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { tell } from './live.ts';

/** One note for each day. */
export const noteRouter = Router();
const date = z.iso.date('Enter a valid date');

noteRouter.get('/notes/:day', async (req, res) => {
  const { rows } = await req.db.query('select text from pl_note where day=$1', [date.parse(req.params.day)]);
  res.json({ text: rows[0]?.text ?? '' });
});
noteRouter.put('/notes/:day', async (req, res) => {
  const day = date.parse(req.params.day), { text } = z.object({ text: z.string().max(50_000, 'This note is too long') }).strict().parse(req.body);
  if (text.trim()) await req.db.query('insert into pl_note(day,text) values ($1,$2) on conflict (day) do update set text=excluded.text, changed_at=now()', [day, text]);
  else await req.db.query('delete from pl_note where day=$1', [day]);
  tell(req.db, { notes: true });
  res.json({ ok: true });
});

/** The notes with all these words, latest first, each with the place around the first of them. */
export async function searchNotes(db: Pool, words: string, limit = 30): Promise<{ day: string; text: string }[]> {
  const all = words.split(/\s+/);
  const { rows } = await db.query<{ day: string; text: string }>('select day, text from pl_note where text ilike all($1) order by day desc limit $2', [all.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`), limit]);
  return rows.map(({ day, text }) => {
    const flat = text.replace(/\s+/g, ' ').trim(), at = Math.max(0, flat.toLowerCase().indexOf(all[0].toLowerCase())), from = at < 40 ? 0 : flat.lastIndexOf(' ', at - 20) + 1;
    return { day, text: `${from ? '…' : ''}${flat.slice(from, from + 160)}${flat.length > from + 160 ? '…' : ''}` };
  });
}
