import { computed, ref } from 'vue';
import { get } from '#base/api.js';
import { base, eventColors } from './basics.js';

/** Calendars and settings, shared by every screen of this app. */
export const meta = ref(null);
export async function reloadMeta() { meta.value = await get(`${base}/meta`); }

export const settings = computed(() => meta.value.settings);
export const calendars = computed(() => meta.value?.calendars ?? []);
export const lists = computed(() => meta.value?.lists ?? []);
export const listOf = (id) => lists.value.find((l) => l.id === id);
export const usable = computed(() => calendars.value.filter((c) => c.writable));
const byId = computed(() => new Map(calendars.value.map((c) => [c.id, c])));
export const calendarOf = (id) => byId.value.get(id);
export const hexOf = (i) => eventColors.find((c) => c.id === i.color)?.hex ?? calendarOf(i.calendar_id)?.color ?? '#8a8a8a';

/** Goes up when something changed, here or in another window. Pages load again when it does. */
export const changes = ref(0);
let soon;
export function bump() { clearTimeout(soon); soon = setTimeout(() => { changes.value++; }, 25); }
