import { computed, watch } from 'vue';
import { useGet } from '../../api.ts';
import { screens } from '../registry.ts';
import { dayOf, nearby, todayDay } from './dates.ts';
import { changes, meta, settings } from './meta.ts';
import { type AppDay, base } from './types.ts';

/** The other apps of PA that have something for the calendar, such as card payments. Here it can only be looked at. */
export const others = computed(() => meta.value?.others ?? []);
export function useAppDays(query: () => string) {
  const { data, reload } = useGet<AppDay[]>(() => `${base}/days?${query()}`);
  watch(changes, reload);
  return computed(() => (data.value ?? []).filter((d) => !settings.value.hidden_apps.includes(d.app)));
}
export const iconOf = (d: AppDay) => screens[d.app].icon;
export const isMissed = (d: AppDay) => !d.done && dayOf(d.day) < todayDay();
/** "Due tomorrow", "Was due Tue, 15 Dec", "Paid yesterday" */
export const stateOf = (d: AppDay) => (d.done ? `${d.done.word} ${nearby(dayOf(d.done.day))}` : `${isMissed(d) ? 'Was due' : 'Due'} ${nearby(dayOf(d.day))}`);
