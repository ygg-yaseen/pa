import { computed, watch } from 'vue';
import { useGet } from '#base/api.js';
import { screens } from '#base/modules.js';
import { base } from './basics.js';
import { dayOf, nearby, todayDay } from './dates.js';
import { changes, meta, settings } from './meta.js';

/** The other apps of PA that have something for the calendar, such as card payments. Here it can only be looked at. */
export const others = computed(() => meta.value?.others ?? []);
export function useAppDays(query) {
  const { data, reload } = useGet(() => `${base}/days?${query()}`);
  watch(changes, reload);
  return computed(() => (data.value ?? []).filter((d) => !settings.value.hidden_apps.includes(d.app)));
}
export const iconOf = (d) => screens[d.app].icon;
export const isMissed = (d) => !d.done && dayOf(d.day) < todayDay();
/** "Due tomorrow", "Was due Tue, 15 Dec", "Paid yesterday" */
export const stateOf = (d) => (d.done ? `${d.done.word} ${nearby(dayOf(d.done.day))}` : `${isMissed(d) ? 'Was due' : 'Due'} ${nearby(dayOf(d.day))}`);
