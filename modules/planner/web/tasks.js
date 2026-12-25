import { toast } from 'frappe-ui';
import { computed, ref, watch } from 'vue';
import { del, patch, post, useGet } from '#base/api.js';
import { base } from './basics.js';
import { clock, dateOf, dayOf, dayText, nearby, nearText, spanOf, timed, toClock, todayDay, toMinutes, whole } from './dates.js';
import { changes } from './meta.js';
import { changed, moving } from './ui.js';

/** Ticks and strikes show at once, before the list has loaded again. */
const ticked = ref(new Map());
export const isDone = (t) => ticked.value.get(t.id) ?? t.done_at !== null;

/** Tasks with their steps, loaded again whenever something changes. */
export function useTasks(query) {
  return load(() => `${base}/tasks?${query()}`);
}
/** The same for tasks that are done, latest first. */
export const useFinished = (query) => load(() => `${base}/tasks/finished?${query()}`);
function load(path) {
  const { data, error, reload } = useGet(path);
  watch(changes, reload);
  watch(data, () => { ticked.value = new Map(); if (moving.value?.key.startsWith('task/')) moving.value = null; });
  return { data, tasks: computed(() => nest(data.value ?? [])), error, reload };
}
export function nest(all) {
  const steps = Map.groupBy(all.filter((t) => t.parent_id), (t) => t.parent_id);
  return all.filter((t) => !t.parent_id).map((t) => ({ ...t, steps: steps.get(t.id) ?? [] }));
}

/* ---------- on the calendar ---------- */

export const taskKey = (t) => `task/${t.id}`;
/** A task without a length takes up half an hour. */
export const lengthOf = (t) => t.minutes ?? 30;
export const whenOf = (t) => {
  const day = dayOf(t.due);
  return t.due_time === null ? whole(day) : timed(day, toMinutes(t.due_time), toMinutes(t.due_time) + lengthOf(t));
};
/** A place on the calendar as the day, time and length of a task. */
export function planOf(when, minutes = null) {
  const { day, from, to } = spanOf(when), length = Math.min(1440, to - from);
  return when.all_day ? { due: dateOf(day), due_time: null } : { due: dateOf(day), due_time: toClock(from), minutes: length === lengthOf({ minutes }) ? minutes : length };
}

/* ---------- words ---------- */

/** Late: its day has gone by, or its time today. */
export function isLate(t, now) {
  if (t.due === null || isDone(t)) return false;
  const gap = dayOf(t.due) - todayDay();
  return gap < 0 || (gap === 0 && t.due_time !== null && toMinutes(t.due_time) < now.getHours() * 60 + now.getMinutes());
}
/** "Tomorrow, 5 pm" */
export const dueText = (due, time) => `${Math.abs(dayOf(due) - todayDay()) < 7 ? nearText(dayOf(due)) : dayText(dayOf(due))}${time ? `, ${clock(toMinutes(time))}` : ''}`;
export const lengthText = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

/* ---------- changes: each one can be taken back ---------- */

export async function addTask(body, said = 'Added') { changed(said, await post(`${base}/tasks`, body)); }
export async function changeTask(t, body, said = 'Saved') { changed(said, await patch(`${base}/tasks/${t.id}`, body)); }
/** For buttons without a form to show an error in. */
const tell = async (run) => { try { await run(); return true; } catch (e) { toast.error(e.message); return false; } };

export const tick = (t) => tell(async () => {
  const done = !isDone(t);
  ticked.value = new Map(ticked.value).set(t.id, done);
  try {
    const r = await post(`${base}/tasks/${t.id}/done`, { done, today: dateOf(todayDay()) });
    changed(!done ? 'Back on the list' : r.next ? `Done. The next one is ${nearby(dayOf(r.next))}` : 'Done', r);
  } catch (e) { const back = new Map(ticked.value); back.delete(t.id); ticked.value = back; throw e; }
});
/** Moves a task to another place on the calendar. */
export const planTask = async (t, when) => {
  moving.value = { key: taskKey(t), when };
  if (!(await tell(() => changeTask(t, planOf(when, t.minutes), 'Moved')))) moving.value = null;
};
export const putOn = (t, day) => tell(() => changeTask(t, { due: day === null ? null : dateOf(day) }, day === null ? 'Has no day now' : `Moved to ${nearby(day)}`));
export const putAllOn = (list, day) => tell(async () => { changed(`${list.length === 1 ? 'Moved' : `${list.length} tasks moved`} to ${nearby(day)}`, await post(`${base}/tasks/move`, { ids: list.map((t) => t.id), due: dateOf(day) })); });
export const moveTo = (t, list_id, name) => tell(() => changeTask(t, { list_id }, `Moved to ${name}`));
export const placeTask = (t, list_id, before) => tell(async () => { changed('Moved', await post(`${base}/tasks/${t.id}/place`, { list_id, before })); });
export const removeTask = (t) => tell(async () => { changed('Deleted', await del(`${base}/tasks/${t.id}`)); });
export const copyOf = (t) => ({
  list_id: t.list_id, title: t.title, notes: t.notes, due: t.due, due_time: t.due_time, minutes: t.minutes, priority: t.priority, rule: t.rule, reminders: t.reminders, steps: t.steps.map((s) => ({ title: s.title, done: false })),
});

/* ---------- in groups ---------- */

const byTime = (a, b) => (a.due ?? '9').localeCompare(b.due ?? '9') || (a.due_time ?? '99').localeCompare(b.due_time ?? '99') || b.priority - a.priority || a.position - b.position;
const groups = (list) => list.filter(([, , t]) => t.length).map(([key, name, t]) => ({ key, name, tasks: t.toSorted(byTime) }));
/** Overdue, today, each day of the coming week, later, and no day. */
export function byDay(tasks, today) {
  const gap = (t) => (t.due === null ? null : dayOf(t.due) - today), on = (test) => tasks.filter((t) => { const n = gap(t); return n !== null && test(n); });
  return groups([
    ['late', 'Overdue', on((n) => n < 0)], ...Array.from({ length: 7 }, (_, i) => [`day${i}`, nearText(today + i), on((n) => n === i)]),
    ['later', 'Later', on((n) => n > 6)], ['none', 'No day', tasks.filter((t) => t.due === null)],
  ]);
}
export const byPriority = (tasks) => groups([[3, 'High'], [2, 'Medium'], [1, 'Low'], [0, 'No priority']].map(([p, name]) => [`p${p}`, String(name), tasks.filter((t) => t.priority === p)]));
