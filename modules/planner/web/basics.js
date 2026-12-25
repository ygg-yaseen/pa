/*
 * What the server sends (see routes.py, events.py and tasks.py):
 *
 * meta      { calendars, lists, others, settings }
 *   calendar  { id, name, color, visible, writable, reminders, google_id }. google_id: it is one of Google's; the others are only in PA
 *   list      { id, name, color, open }. open: how many tasks are still to do
 *   other     { id, name, days }. Another app that has something for the calendar; days: what those things are called
 * event     { event, origin, all_day, start, end, time_zone, calendar_id, title, notes, location, color, busy, reminders, rule, repeats, changed, call, google, refused }
 *             A repeating one comes once for every time it happens, told apart by `origin`.
 *             start, end: dates for all-day events, the last day included; moments in time for the others
 *             google: { link, locked, answer, guests }. locked: somebody else's event, of which only the colour, the reminders and `busy` are yours
 *             refused: why Google did not take the last change
 * task      { id, list_id, parent_id, title, notes, due, due_time, minutes, priority, rule, reminders, done_at, position }
 *             due_time: on the clock of wherever you are. parent_id: this is a step of another task
 * day       { app, key, day, title, value, text, color, done, path }. What another app has on a day, such as a payment that is due; done: { word, day } or null
 */

export const base = '/apps/planner';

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
export const colorChoices = (now) => [...Object.entries(colors).map(([name, hex]) => ({ value: hex, hex, name })), ...(now && !Object.values(colors).includes(now) ? [{ value: now, hex: now, name: 'Now' }] : [])];
/** One that nothing else has yet. */
export const freeColor = (taken) => Object.values(colors).find((hex) => !taken.some((t) => t.color === hex)) ?? colors.Blue;
