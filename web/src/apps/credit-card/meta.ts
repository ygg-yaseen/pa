import { computed, ref } from 'vue';
import { get } from '../../api.ts';
import { addMonths, month, thisMonth } from '../../format.ts';
import { base, type Meta } from './types.ts';

/** Cards, categories and the months on record, shared by every screen of this app. */
export const meta = ref<Meta | null>(null);
export async function reloadMeta() { meta.value = await get<Meta>(`${base}/meta`); }

export const cards = computed(() => meta.value?.cards ?? []);
export const categories = computed(() => meta.value?.categories ?? []);
export const cardOptions = computed(() => [{ label: 'All cards', value: '' }, ...cards.value.map((c) => ({ label: c.name, value: String(c.id) }))]);

/** Months from the first statement (or two years back) to next month, newest first. */
export const monthOptions = computed(() => {
  const now = thisMonth(), oldest = addMonths(now, -24);
  const first = meta.value?.range.first && meta.value.range.first < oldest ? meta.value.range.first : oldest;
  let p = [addMonths(now, 1), meta.value?.range.last ?? ''].sort().at(-1)!;
  const out: { label: string; value: string }[] = [];
  for (; p >= first; p = addMonths(p, -1)) out.push({ label: month(p), value: p });
  return out;
});
export const num = (s: string | number | null | undefined) => (s === null || s === undefined || String(s).trim() === '' ? null : Number(String(s).replaceAll(',', '')));
