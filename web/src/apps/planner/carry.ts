import { onMounted, onUnmounted, shallowRef } from 'vue';
import type { TopTask } from './types.ts';

/**
 * A task picked up with the pointer, to be put down elsewhere on the page: on a day, an hour, another list or another place in its list.
 * A zone says whether the pointer is over it, and shows where the task would go.
 */
export type Zone = { over: (e: PointerEvent, t: TopTask) => boolean; out: () => void; drop: (t: TopTask) => void };
const zones = new Set<Zone>();
export function useZone(zone: Zone) { onMounted(() => { zones.add(zone); }); onUnmounted(() => { zones.delete(zone); }); }
export const carried = shallowRef<{ task: TopTask; x: number; y: number } | null>(null);

export function pickUp(start: PointerEvent, task: TopTask) {
  if (start.button || start.pointerType === 'touch') return; // fingers scroll
  let zone: Zone | undefined;
  const move = (e: PointerEvent) => {
    if (!carried.value && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 5) return;
    carried.value = { task, x: e.clientX, y: e.clientY };
    const now = [...zones].find((z) => z.over(e, task));
    if (now !== zone) zone?.out();
    zone = now;
  };
  const stop = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', stop); window.removeEventListener('keydown', escape, true);
    zone?.out(); zone = undefined; carried.value = null;
  };
  const still = () => { // the click that follows belongs to the drag
    const swallow = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true));
  };
  const up = () => { const target = zone, on = Boolean(carried.value); if (on) still(); if (on && target) target.drop(task); stop(); };
  const escape = (e: KeyboardEvent) => { if (e.key === 'Escape' && carried.value) { e.stopPropagation(); still(); stop(); } };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', stop); window.addEventListener('keydown', escape, true);
}
