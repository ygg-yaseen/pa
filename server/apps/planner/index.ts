import type { PaApp } from '../registry.ts';
import { outside } from './google-routes.ts';
import { startSync, stopSync } from './google/sync.ts';
import { tell } from './live.ts';
import { router } from './routes.ts';
import { migrations } from './schema.ts';

export const planner: PaApp = {
  id: 'planner',
  name: 'Planner',
  tagline: 'Your calendar, tasks and days in one place',
  features: ['Works with your Google Calendar, both ways', 'Calendar by month, week, day or as a list', 'Repeating events, reminders and several calendars', 'Tasks with lists, steps, priorities and repeats'],
  router,
  outside,
  start: startSync,
  stop: stopSync,
  daysChanged: (db) => tell(db, { meta: true, events: true }),
  migrations,
};
