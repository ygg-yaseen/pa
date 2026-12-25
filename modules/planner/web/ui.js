import { dialog, toast } from 'frappe-ui';
import { ref, shallowRef } from 'vue';
import { del, patch, post } from '#base/api.js';
import { base } from './basics.js';
import { minutesOf, now, timed, todayDay } from './dates.js';
import { bump, settings } from './meta.js';

/*
 * What can be sent for an event: { calendar_id, title, notes, location, when, rule, color, busy, reminders }; when: { all_day, start, end, time_zone }
 * For a task: { list_id, title, notes, due, due_time, minutes, priority, rule, reminders, steps }; a step: { id, title, done }, a new one without an id
 */

/** Everything that opens over a page. EventLayer.vue shows it, any screen may ask for it. */
export const detail = shallowRef(null); // the card beside an event, a task or something from another app
export const taskForm = shallowRef(null);
export const searching = ref(false);
/** A found event, which the calendar opens once its day is on the page. */
export const wanted = shallowRef(null);
export const draft = ref(null); // a new event, already drawn on the calendar
export const editing = shallowRef(null);
export const question = shallowRef(null);
/** An event or task shown at its new place while the change is on its way. */
export const moving = shallowRef(null);

export const itemKey = (i) => `${i.event}/${i.origin ?? ''}`;
export const anyOpen = () => Boolean(detail.value || draft.value || editing.value || question.value || taskForm.value || searching.value);
export function closeAll() { detail.value = null; draft.value = null; editing.value = null; taskForm.value = null; searching.value = false; question.value?.answer(null); }

/** Before a reminder opens what it is about. False while a form is open: what was typed there comes first. */
export function makeWay() {
  searching.value = false;
  if (draft.value) { editing.value = { start: draft.value }; draft.value = null; } // it stands beside a day that may go out of sight
  return !editing.value && !taskForm.value;
}

/** A new event at the next full hour today, or in the morning of another day. */
export function newEvent(day = todayDay()) {
  const from = day === todayDay() ? Math.min(23 * 60, Math.ceil((minutesOf(now.value) + 1) / 60) * 60) : 9 * 60;
  editing.value = { start: { when: timed(day, from, from + settings.value.length) } };
}

const ask = (verb, choices) => (choices.length === 1 ? Promise.resolve(choices[0]) : new Promise((resolve) => {
  question.value = { verb, choices, answer: (s) => { question.value = null; resolve(s); } };
}));

let last = '', shown;
async function takeBack(key) {
  if (last === key) last = '';
  try { await post(`${base}/undo`, { undo: key }); toast.success('Undone'); } catch (e) { toast.error(e.message); }
  bump();
}
/** Every change can be taken back, from the message or with ⌘Z. */
export const undoLast = () => { if (last) { toast.dismiss(shown); void takeBack(last); } };
export function changed(said, { undo }) {
  if (last) toast.dismiss(shown); // only the last change can be taken back
  last = undo;
  bump();
  shown = toast.success(said, { action: { label: 'Undo', onClick: () => takeBack(undo) } });
}

export async function addEvent(body) { changed('Added', await post(`${base}/events`, body)); }

/** A series of somebody else's cannot be cut in two. */
const scopesOf = (i) => (i.google?.locked ? ['one', 'all'] : ['one', 'following', 'all']);

/** False when the person changed their mind about which events of a series to change. */
export async function changeEvent(i, body, said = 'Saved') {
  const scope = i.repeats ? await ask('Change', body.calendar_id !== undefined ? ['all'] : body.rule !== undefined ? ['following', 'all'] : scopesOf(i)) : 'all';
  if (!scope) return false;
  changed(said, await patch(`${base}/events/${i.event}`, { ...body, scope, ...(i.origin ? { origin: i.origin } : {}) }));
  return true;
}
export async function moveEvent(i, when) {
  moving.value = { key: itemKey(i), when };
  try { if (!(await changeEvent(i, { when }, 'Moved'))) moving.value = null; } catch (e) { moving.value = null; toast.error(e.message); }
}
/** Whoever invited others takes the event out of their calendars as well. */
function sure(i) {
  const guests = i.google?.guests ?? [], others = guests.filter((g) => !g.me).length;
  if (!others || !guests.some((g) => g.me && g.host)) return Promise.resolve(true);
  return new Promise((done) => dialog.danger({
    title: `Delete “${i.title || '(No title)'}”?`, message: `It also disappears from ${others === 1 ? 'your guest’s calendar' : `the calendars of your ${others} guests`}. They get no mail about it.`,
    onConfirm: () => done(true), onCancel: () => done(false),
  }));
}
export async function removeEvent(i) {
  const scope = i.repeats ? await ask('Delete', scopesOf(i)) : 'all';
  if (!scope || !(await sure(i))) return false;
  try { changed('Deleted', await del(`${base}/events/${i.event}?scope=${scope}${i.origin ? `&origin=${i.origin}` : ''}`)); return true; } catch (e) { toast.error(e.message); return false; }
}
