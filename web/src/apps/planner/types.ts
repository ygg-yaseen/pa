export const base = '/apps/planner';

export type Calendar = { id: number; name: string; color: string; visible: boolean; writable: boolean; reminders: number[] };
export type Settings = { week_start: number; clock: '12' | '24'; day_start: string; day_end: string; length: number; default_calendar: number | null };
export type Meta = { calendars: Calendar[]; settings: Settings };

/** Dates for all-day events, the last day included; moments in time for the others. */
export type When = { all_day: boolean; start: string; end: string; time_zone: string };
/** One event as a calendar shows it. A repeating one gives an item for every time it happens, told apart by `origin`. */
export type Item = When & {
  event: number; origin: string | null; calendar_id: number; title: string; notes: string | null; location: string | null;
  color: number | null; busy: boolean; reminders: number[] | null; rule: string | null; repeats: boolean; changed: boolean;
};
export type Scope = 'one' | 'following' | 'all';

/** The colours Google Calendar lets a single event have, by its own numbers. */
export const eventColors = [
  { id: 11, name: 'Tomato', hex: '#d50000' }, { id: 4, name: 'Flamingo', hex: '#e67c73' }, { id: 6, name: 'Tangerine', hex: '#f4511e' },
  { id: 5, name: 'Banana', hex: '#f6bf26' }, { id: 2, name: 'Sage', hex: '#33b679' }, { id: 10, name: 'Basil', hex: '#0b8043' },
  { id: 7, name: 'Peacock', hex: '#039be5' }, { id: 9, name: 'Blueberry', hex: '#3f51b5' }, { id: 1, name: 'Lavender', hex: '#7986cb' },
  { id: 3, name: 'Grape', hex: '#8e24aa' }, { id: 8, name: 'Graphite', hex: '#616161' },
];
/** Told apart easily, also by people who see fewer colours. */
export const calendarColors = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
