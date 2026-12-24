import type { PaApp } from '../registry.ts';
import { router } from './routes.ts';
import { migrations } from './schema.ts';

export const planner: PaApp = {
  id: 'planner',
  name: 'Planner',
  tagline: 'Your calendar, tasks and days in one place',
  features: ['Calendar by month, week, day or as a list', 'Repeating events, reminders and several calendars', 'Tasks with lists, steps, priorities and repeats'],
  router,
  migrations,
};
