import { toast } from 'frappe-ui';
import { computed, ref, watch } from 'vue';
import { del, patch, post, useGet } from '../../api.ts';
import { clock, dateOf, dayOf, dayText, nearText, spanOf, timed, toClock, todayDay, toMinutes, whole } from './dates.ts';
import { changes } from './meta.ts';
import { base, type Task, type TopTask, type When } from './types.ts';
import { changed, moving, type TaskBody } from './ui.ts';

/** Ticks and strikes show at once, before the list has loaded again. */
const ticked = ref(new Map<number, boolean>());
export const isDone = (t: Task) => ticked.value.get(t.id) ?? t.done_at !== null;

/** Tasks with their steps, loaded again whenever something changes. */
export function useTasks(query: () => string) {
  return load(() => `${base}/tasks?${query()}`);
}
/** The same for tasks that are done, latest first. */
export const useFinished = (query: () => string) => load(() => `${base}/tasks/finished?${query()}`);
function load(path: () => string) {
  const { data, error, reload } = useGet<Task[]>(path);
  watch(changes, reload);
  watch(data, () => { ticked.value = new Map(); if (moving.value?.key.startsWith('task/')) moving.value = null; });
  return { data, tasks: computed(() => nest(data.value ?? [])), error, reload };
}
export function nest(all: Task[]): TopTask[] {
  const steps = Map.groupBy(all.filter((t) => t.parent_id), (t) => t.parent_id);
  return all.filter((t) => !t.parent_id).map((t) => ({ ...t, steps: steps.get(t.id) ?? [] }));
}

/* ---------- on the calendar ---------- */

export const taskKey = (t: Task) => `task/${t.id}`;
/** A task without a length takes up half an hour. */
export const lengthOf = (t: Pick<Task, 'minutes'>) => t.minutes ?? 30;
export const whenOf = (t: Pick<Task, 'due' | 'due_time' | 'minutes'>): When => {
  const day = dayOf(t.due!);
  return t.due_time === null ? whole(day) : timed(day, toMinutes(t.due_time), toMinutes(t.due_time) + lengthOf(t));
};
/** A place on the calendar as the day, time and length of a task. */
export function planOf(when: When, minutes: number | null = null) {
  const { day, from, to } = spanOf(when), length = Math.min(1440, to - from);
  return when.all_day ? { due: dateOf(day), due_time: null } : { due: dateOf(day), due_time: toClock(from), minutes: length === lengthOf({ minutes }) ? minutes : length };
}

/* ---------- words ---------- */

/** Late: its day has gone by, or its time today. */
export function isLate(t: Task, now: Date) {
  if (t.due === null || isDone(t)) return false;
  const gap = dayOf(t.due) - todayDay();
  return gap < 0 || (gap === 0 && t.due_time !== null && toMinutes(t.due_time) < now.getHours() * 60 + now.getMinutes());
}
/** "Tomorrow, 5 pm" */
export const dueText = (due: string, time: string | null) => `${Math.abs(dayOf(due) - todayDay()) < 7 ? nearText(dayOf(due)) : dayText(dayOf(due))}${time ? `, ${clock(toMinutes(time))}` : ''}`;
export const lengthText = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

/* ---------- changes: each one can be taken back ---------- */

type Answer = { undo: string; id: number };
export async function addTask(body: Partial<TaskBody> & { title: string }, said = 'Added') { changed(said, await post<Answer>(`${base}/tasks`, body)); }
export async function changeTask(t: Task, body: Partial<TaskBody>, said = 'Saved') { changed(said, await patch<Answer>(`${base}/tasks/${t.id}`, body)); }
/** For buttons without a form to show an error in. */
const tell = async (run: () => Promise<void>) => { try { await run(); return true; } catch (e) { toast.error((e as Error).message); return false; } };

export const tick = (t: Task) => tell(async () => {
  const done = !isDone(t);
  ticked.value = new Map(ticked.value).set(t.id, done);
  try {
    const r = await post<Answer & { next: string | null }>(`${base}/tasks/${t.id}/done`, { done, today: dateOf(todayDay()) });
    changed(!done ? 'Back on the list' : r.next ? `Done. The next one is ${nearText(dayOf(r.next)).replace(/^To/, 'to')}` : 'Done', r);
  } catch (e) { const back = new Map(ticked.value); back.delete(t.id); ticked.value = back; throw e; }
});
/** Moves a task to another place on the calendar. */
export const planTask = async (t: Task, when: When) => {
  moving.value = { key: taskKey(t), when };
  if (!(await tell(() => changeTask(t, planOf(when, t.minutes), 'Moved')))) moving.value = null;
};
export const putOn = (t: Task, day: number | null) => tell(() => changeTask(t, { due: day === null ? null : dateOf(day) }, day === null ? 'Has no day now' : `Moved to ${nearText(day).replace(/^To/, 'to')}`));
export const putAllOn = (list: Task[], day: number) => tell(async () => { changed(`${list.length === 1 ? 'Moved' : `${list.length} tasks moved`} to ${nearText(day).replace(/^To/, 'to')}`, await post<Answer>(`${base}/tasks/move`, { ids: list.map((t) => t.id), due: dateOf(day) })); });
export const moveTo = (t: Task, list_id: number, name: string) => tell(() => changeTask(t, { list_id }, `Moved to ${name}`));
export const placeTask = (t: Task, list_id: number, before: number | null) => tell(async () => { changed('Moved', await post<Answer>(`${base}/tasks/${t.id}/place`, { list_id, before })); });
export const removeTask = (t: Task) => tell(async () => { changed('Deleted', await del<Answer>(`${base}/tasks/${t.id}`)); });
export const copyOf = (t: TopTask): Partial<TaskBody> => ({
  list_id: t.list_id, title: t.title, notes: t.notes, due: t.due, due_time: t.due_time, minutes: t.minutes, priority: t.priority, rule: t.rule, reminders: t.reminders, steps: t.steps.map((s) => ({ title: s.title, done: false })),
});

/* ---------- in groups ---------- */

export type Group = { key: string; name: string; tasks: TopTask[] };
const byTime = (a: Task, b: Task) => (a.due ?? '9').localeCompare(b.due ?? '9') || (a.due_time ?? '99').localeCompare(b.due_time ?? '99') || b.priority - a.priority || a.position - b.position;
const groups = (list: [string, string, TopTask[]][]): Group[] => list.filter(([, , t]) => t.length).map(([key, name, t]) => ({ key, name, tasks: t.toSorted(byTime) }));
/** Overdue, today, each day of the coming week, later, and no day. */
export function byDay(tasks: TopTask[], today: number): Group[] {
  const gap = (t: Task) => (t.due === null ? null : dayOf(t.due) - today), on = (test: (n: number) => boolean) => tasks.filter((t) => { const n = gap(t); return n !== null && test(n); });
  return groups([
    ['late', 'Overdue', on((n) => n < 0)], ...Array.from({ length: 7 }, (_, i): [string, string, TopTask[]] => [`day${i}`, nearText(today + i), on((n) => n === i)]),
    ['later', 'Later', on((n) => n > 6)], ['none', 'No day', tasks.filter((t) => t.due === null)],
  ]);
}
export const byPriority = (tasks: TopTask[]): Group[] => groups([[3, 'High'], [2, 'Medium'], [1, 'Low'], [0, 'No priority']].map(([p, name]) => [`p${p}`, String(name), tasks.filter((t) => t.priority === p)]));
