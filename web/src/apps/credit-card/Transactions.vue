<script setup lang="ts">
import { Button, DatePicker, Select, TextInput, toast } from 'frappe-ui';
import { computed, ref, watch } from 'vue';
import AppHeader from '../../components/AppHeader.vue';
import { month } from '../../format.ts';
import { useQuery } from '../../query.ts';
import { isMobile, isNarrow } from '../../session.ts';
import { cardOptions, categories, monthOptions, reloadMeta } from './meta.ts';
import TxGroups from './TxGroups.vue';
import TxPage from './TxPage.vue';
import { base, GROUPS, type GroupKey, type Kind, kindName } from './types.ts';

const FILTERS = ['q', 'card', 'category', 'kind', 'from', 'to', 'dateFrom', 'dateTo', 'min', 'max', 'counted', 'merchant', 'location'];
const EXTRA = [['from', 'to'], ['dateFrom', 'dateTo'], ['min', 'max'], ['counted']];
const { q: v, set } = useQuery();
const filter = computed(() => new URLSearchParams(FILTERS.flatMap((k) => (v(k) ? [[k, v(k)]] : []))).toString());
const group = computed(() => (v('group') in GROUPS ? (v('group') as GroupKey) : ''));
const picks = computed(() => [
  { key: 'card', label: 'Card', width: '!w-32', options: cardOptions.value },
  { key: 'category', label: 'Category', width: '!w-40', options: [{ label: 'All categories', value: '' }, ...categories.value] },
  { key: 'kind', label: 'Type', width: '!w-36', options: [{ label: 'All types', value: '' }, ...(Object.keys(kindName) as Kind[]).map((k) => ({ label: kindName[k], value: k }))] },
]);
const totals = { key: 'counted', label: 'In statement total', options: [{ label: 'Any', value: '' }, { label: 'Counted', value: '1' }, { label: 'Not counted', value: '0' }] };
/** Filters hidden behind the button; a narrow page hides the three main ones there too. */
const extraCount = computed(() => [...EXTRA, ...(isNarrow.value ? picks.value.map((p) => [p.key]) : [])].filter((keys) => keys.some(v)).length);
const more = ref(false);
const selecting = ref(false);
const version = ref(0);
watch(group, () => { selecting.value = false; });

const text = ref(v('q'));
watch(() => v('q'), (x) => { text.value = x; });
const chips = computed(() => [
  ...(v('merchant') ? [{ keys: ['merchant'], label: v('merchant') }] : []), ...(v('location') ? [{ keys: ['location'], label: v('location') }] : []),
  ...(!more.value && (v('from') || v('to')) ? [{ keys: ['from', 'to'], label: v('from') === v('to') ? month(v('from')) : [v('from') && `from ${month(v('from'))}`, v('to') && `to ${month(v('to'))}`].filter(Boolean).join(' ') }] : []),
]);
const clear = (keys: string[]) => set(Object.fromEntries(keys.map((k) => [k, ''])));
const changed = () => { version.value++; void reloadMeta(); };

async function download() {
  const r = await fetch(`/api${base}/transactions/export?${filter.value}`);
  if (!r.ok) { toast.error('Could not export'); return; }
  const url = URL.createObjectURL(await r.blob());
  Object.assign(document.createElement('a'), { href: url, download: 'transactions.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<template>
  <AppHeader title="Transactions">
    <Button v-if="!group" :variant="isMobile ? 'ghost' : 'subtle'" :label="selecting ? 'Done' : 'Select'" @click="selecting = !selecting" />
    <Button v-if="!isMobile" icon-left="lucide-download" label="Export" @click="download" />
  </AppHeader>
  <div class="page">
    <div class="flex flex-wrap items-center gap-2">
      <div class="flex-1 max-lg:min-w-full lg:min-w-52 lg:max-w-xs"><TextInput :model-value="text" type="search" placeholder="Search merchant, city, note, amount" aria-label="Search" :debounce="250" @update:model-value="(x) => set({ q: x })"><template #prefix><span class="lucide-search size-4 text-ink-gray-5" /></template></TextInput></div>
      <Select v-for="p in isNarrow ? [] : picks" :key="p.key" :class="p.width" :model-value="v(p.key)" :options="p.options" :aria-label="p.label" @update:model-value="(x) => set({ [p.key]: x })" />
      <Button icon-left="lucide-sliders-horizontal" :label="extraCount ? `Filters (${extraCount})` : 'Filters'" :aria-expanded="more" @click="more = !more" />
      <Button v-if="filter" variant="ghost" label="Clear" tooltip="Clear search and filters" @click="clear(FILTERS)" />
      <Select class="ms-auto !w-48 max-lg:!w-40" :model-value="group" :options="[{ label: 'No grouping', value: '' }, ...Object.entries(GROUPS).map(([value, n]) => ({ label: `${isNarrow ? 'By' : 'Group by'} ${n.toLowerCase()}`, value }))]" aria-label="Group by" @update:model-value="(x) => set({ group: x })" />
    </div>
    <div v-if="more" class="panel grid grid-cols-2 gap-3 p-3 lg:grid-cols-4">
      <Select v-for="p in isNarrow ? [...picks, totals] : []" :key="p.key" :label="p.label" :model-value="v(p.key)" :options="p.options" @update:model-value="(x) => set({ [p.key]: x })" />
      <Select label="Statement from" :model-value="v('from')" :options="[{ label: 'Any month', value: '' }, ...monthOptions]" @update:model-value="(x) => set({ from: x })" />
      <Select label="Statement to" :model-value="v('to')" :options="[{ label: 'Any month', value: '' }, ...monthOptions]" @update:model-value="(x) => set({ to: x })" />
      <DatePicker label="Date from" format="D MMM YYYY" clearable :model-value="v('dateFrom')" @update:model-value="(x: string) => set({ dateFrom: x })" />
      <DatePicker label="Date to" format="D MMM YYYY" clearable :model-value="v('dateTo')" @update:model-value="(x: string) => set({ dateTo: x })" />
      <TextInput label="Amount from (₹)" type="number" :debounce="250" :model-value="v('min')" @update:model-value="(x) => set({ min: x })" />
      <TextInput label="Amount to (₹)" type="number" :debounce="250" :model-value="v('max')" @update:model-value="(x) => set({ max: x })" />
      <Select v-if="!isNarrow" :label="totals.label" :model-value="v('counted')" :options="totals.options" @update:model-value="(x) => set({ counted: x })" />
    </div>
    <div v-if="chips.length" class="-mt-2 flex flex-wrap items-center gap-2">
      <Button v-for="c in chips" :key="c.keys[0]" variant="outline" icon-right="lucide-x" :label="c.label" @click="clear(c.keys)" />
    </div>
    <TxGroups v-if="group" :key="group" :by="group" :filter="filter" :version="version" @changed="changed" />
    <TxPage v-else :filter="filter" :version="version" :selecting="selecting" summary @changed="changed" />
  </div>
</template>
