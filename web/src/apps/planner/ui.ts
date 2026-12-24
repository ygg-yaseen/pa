import { dialog, toast } from 'frappe-ui';
import { ref, shallowRef } from 'vue';
import { del, patch, post } from '../../api.ts';
import { minutesOf, now, timed, todayDay } from './dates.ts';
import { bump, settings } from './meta.ts';
import { type AppDay, base, type Item, type Scope, type TopTask, type When } from './types.ts';

/** What can be sent for an event. */
export type EventBody = { calendar_id: number; title: string; notes: string | null; location: string | null; when: When; rule: string | null; color: number | null; busy: boolean; reminders: number[] | null };
/** What is already known about a new event. */
export type Start = Partial<Omit<EventBody, 'when'>> & { when: When };

/** What can be sent for a task. Steps without an id are new. */
export type TaskBody = { list_id: number; title: string; notes: string | null; due: string | null; due_time: string | null; minutes: number | null; priority: number; rule: string | null; reminders: number[] | null; steps: { id?: number; title: string; done: boolean }[] };

/** Everything that opens over a page. EventLayer.vue shows it, any screen may ask for it. */
export const detail = shallowRef<{ key: string; item: Item | null; task: TopTask | null; other: AppDay | null; el: Element } | null>(null); // the card beside an event, a task or something from another app
export const taskForm = shallowRef<{ task?: TopTask; start?: Partial<TaskBody> } | null>(null);
export const searching = ref(false);
/** A found event, which the calendar opens once its day is on the page. */
export const wanted = shallowRef<Item | null>(null);
export const draft = ref<Start | null>(null); // a new event, already drawn on the calendar
export const editing = shallowRef<{ item?: Item; start?: Start } | null>(null);
export const question = shallowRef<{ verb: 'Change' | 'Delete'; choices: Scope[]; answer: (s: Scope | null) => void } | null>(null);
/** An event or task shown at its new place while the change is on its way. */
export const moving = shallowRef<{ key: string; when: When } | null>(null);

export const itemKey = (i: Item) => `${i.event}/${i.origin ?? ''}`;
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

const ask = (verb: 'Change' | 'Delete', choices: Scope[]) => (choices.length === 1 ? Promise.resolve(choices[0]) : new Promise<Scope | null>((resolve) => {
  question.value = { verb, choices, answer: (s) => { question.value = null; resolve(s); } };
}));

let last = '', shown: string | number | undefined;
async function takeBack(key: string) {
  if (last === key) last = '';
  try { await post(`${base}/undo`, { undo: key }); toast.success('Undone'); } catch (e) { toast.error((e as Error).message); }
  bump();
}
/** Every change can be taken back, from the message or with ⌘Z. */
export const undoLast = () => { if (last) { toast.dismiss(shown); void takeBack(last); } };
export function changed(said: string, { undo }: { undo: string }) {
  if (last) toast.dismiss(shown); // only the last change can be taken back
  last = undo;
  bump();
  shown = toast.success(said, { action: { label: 'Undo', onClick: () => takeBack(undo) } });
}

export async function addEvent(body: Partial<EventBody> & Start) { changed('Added', await post<{ undo: string }>(`${base}/events`, body)); }

/** A series of somebody else's cannot be cut in two. */
const scopesOf = (i: Item): Scope[] => (i.google?.locked ? ['one', 'all'] : ['one', 'following', 'all']);

/** False when the person changed their mind about which events of a series to change. */
export async function changeEvent(i: Item, body: Partial<EventBody>, said = 'Saved'): Promise<boolean> {
  const scope = i.repeats ? await ask('Change', body.calendar_id !== undefined ? ['all'] : body.rule !== undefined ? ['following', 'all'] : scopesOf(i)) : 'all';
  if (!scope) return false;
  changed(said, await patch<{ undo: string }>(`${base}/events/${i.event}`, { ...body, scope, ...(i.origin ? { origin: i.origin } : {}) }));
  return true;
}
export async function moveEvent(i: Item, when: When) {
  moving.value = { key: itemKey(i), when };
  try { if (!(await changeEvent(i, { when }, 'Moved'))) moving.value = null; } catch (e) { moving.value = null; toast.error((e as Error).message); }
}
/** Whoever invited others takes the event out of their calendars as well. */
function sure(i: Item): Promise<boolean> {
  const guests = i.google?.guests ?? [], others = guests.filter((g) => !g.me).length;
  if (!others || !guests.some((g) => g.me && g.host)) return Promise.resolve(true);
  return new Promise((done) => dialog.danger({
    title: `Delete “${i.title || '(No title)'}”?`, message: `It also disappears from ${others === 1 ? 'your guest’s calendar' : `the calendars of your ${others} guests`}. They get no mail about it.`,
    onConfirm: () => done(true), onCancel: () => done(false),
  }));
}
export async function removeEvent(i: Item): Promise<boolean> {
  const scope = i.repeats ? await ask('Delete', scopesOf(i)) : 'all';
  if (!scope || !(await sure(i))) return false;
  try { changed('Deleted', await del<{ undo: string }>(`${base}/events/${i.event}?scope=${scope}${i.origin ? `&origin=${i.origin}` : ''}`)); return true; } catch (e) { toast.error((e as Error).message); return false; }
}
