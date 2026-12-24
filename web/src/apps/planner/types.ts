export const base = '/apps/planner';

export type Calendar = { id: number; name: string; color: string; visible: boolean; writable: boolean; reminders: number[] };
export type Settings = { week_start: number; clock: '12' | '24'; day_start: string; day_end: string; length: number; default_calendar: number | null; show_tasks: boolean };
/** A list of tasks. `open`: how many are still to do. */
export type List = { id: number; name: string; color: string; open: number };
export type Meta = { calendars: Calendar[]; lists: List[]; settings: Settings };

/** Dates for all-day events, the last day included; moments in time for the others. */
export type When = { all_day: boolean; start: string; end: string; time_zone: string };
/** One event as a calendar shows it. A repeating one gives an item for every time it happens, told apart by `origin`. */
export type Item = When & {
  event: number; origin: string | null; calendar_id: number; title: string; notes: string | null; location: string | null;
  color: number | null; busy: boolean; reminders: number[] | null; rule: string | null; repeats: boolean; changed: boolean;
};
export type Scope = 'one' | 'following' | 'all';

/** `due_time` is on the clock of wherever you are. `parent_id`: this is a step of another task. */
export type Task = {
  id: number; list_id: number; parent_id: number | null; title: string; notes: string | null; due: string | null; due_time: string | null; minutes: number | null;
  priority: number; rule: string | null; reminders: number[] | null; done_at: string | null; position: number;
};
export type TopTask = Task & { steps: Task[] };
export const priorities = [
  { value: 0, label: 'None', tone: 'text-ink-gray-5' }, { value: 1, label: 'Low', tone: 'text-ink-blue-6' },
  { value: 2, label: 'Medium', tone: 'text-ink-amber-6' }, { value: 3, label: 'High', tone: 'text-ink-red-6' },
];

/** The colours Google Calendar lets a single event have, by its own numbers. */
export const eventColors = [
  { id: 11, name: 'Tomato', hex: '#d50000' }, { id: 4, name: 'Flamingo', hex: '#e67c73' }, { id: 6, name: 'Tangerine', hex: '#f4511e' },
  { id: 5, name: 'Banana', hex: '#f6bf26' }, { id: 2, name: 'Sage', hex: '#33b679' }, { id: 10, name: 'Basil', hex: '#0b8043' },
  { id: 7, name: 'Peacock', hex: '#039be5' }, { id: 9, name: 'Blueberry', hex: '#3f51b5' }, { id: 1, name: 'Lavender', hex: '#7986cb' },
  { id: 3, name: 'Grape', hex: '#8e24aa' }, { id: 8, name: 'Graphite', hex: '#616161' },
];
/** Told apart easily, also by people who see fewer colours. */
const colors = { Blue: '#257de0', Orange: '#f47230', Teal: '#00b894', Amber: '#f2a600', Pink: '#ee7fac', Green: '#008a17', Violet: '#6a4ce2', Red: '#ec4647' };
/** Colours for a calendar or a list; one that came from elsewhere stays on offer. */
export const colorChoices = (now?: string) => [...Object.entries(colors).map(([name, hex]) => ({ value: hex, hex, name })), ...(now && !Object.values(colors).includes(now) ? [{ value: now, hex: now, name: 'Now' }] : [])];
/** One that nothing else has yet. */
export const freeColor = (taken: { color: string }[]) => Object.values(colors).find((hex) => !taken.some((t) => t.color === hex)) ?? colors.Blue;
