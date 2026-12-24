import { computed, ref } from 'vue';
import { get } from '../../api.ts';
import { base, eventColors, type Item, type Meta, type Settings } from './types.ts';

/** Calendars and settings, shared by every screen of this app. */
export const meta = ref<Meta | null>(null);
export async function reloadMeta() { meta.value = await get<Meta>(`${base}/meta`); }

export const settings = computed<Settings>(() => meta.value!.settings);
export const calendars = computed(() => meta.value?.calendars ?? []);
export const lists = computed(() => meta.value?.lists ?? []);
export const listOf = (id: number) => lists.value.find((l) => l.id === id);
export const usable = computed(() => calendars.value.filter((c) => c.writable));
const byId = computed(() => new Map(calendars.value.map((c) => [c.id, c])));
export const calendarOf = (id: number) => byId.value.get(id);
export const hexOf = (i: Pick<Item, 'color' | 'calendar_id'>) => eventColors.find((c) => c.id === i.color)?.hex ?? calendarOf(i.calendar_id)?.color ?? '#8a8a8a';

/** Goes up when something changed, here or in another window. Pages load again when it does. */
export const changes = ref(0);
let soon: ReturnType<typeof setTimeout> | undefined;
export function bump() { clearTimeout(soon); soon = setTimeout(() => { changes.value++; }, 25); }
