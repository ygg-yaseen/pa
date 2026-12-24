import type { Pool } from 'pg';
import { z } from 'zod';

const time = z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Choose a time');
const schema = z.object({
  week_start: z.number().int().min(0).max(6), // 0 is Sunday
  clock: z.enum(['12', '24']),
  day_start: time, day_end: time, // working hours
  length: z.number().int().min(5).max(480), // minutes of a new event
  default_calendar: z.number().int().nullable(),
  show_tasks: z.boolean(), // on the calendar
  hidden_apps: z.array(z.string().max(40)).max(40), // other apps whose days are not shown
  app_reminder: z.number().int().min(0).max(14).nullable(), // how many days ahead to be reminded of what other apps want done, such as a payment; null: not at all
  task_reminder: time.nullable(), // when to be reminded of the tasks that only have a day; null: not at all
}).strict();
export type Settings = z.infer<typeof schema>;
const defaults: Settings = { week_start: 0, clock: '12', day_start: '09:00', day_end: '18:00', length: 60, default_calendar: null, show_tasks: true, hidden_apps: [], app_reminder: 1, task_reminder: '09:00' };

export async function readSettings(db: Pool): Promise<Settings> {
  const { rows } = await db.query('select key, value from pl_setting');
  return { ...defaults, ...Object.fromEntries(rows.filter((r) => r.key in defaults).map((r) => [r.key, r.value])) };
}
export async function writeSettings(db: Pool, body: unknown) {
  const { day_start, day_end } = { ...(await readSettings(db)), ...schema.partial().parse(body) };
  if (day_end <= day_start) throw new z.ZodError([{ code: 'custom', path: ['day_end'], message: 'The day must end after it starts', input: day_end }]);
  for (const [key, value] of Object.entries(schema.partial().parse(body))) {
    await db.query('insert into pl_setting values ($1,$2) on conflict (key) do update set value=excluded.value', [key, JSON.stringify(value)]);
  }
}
