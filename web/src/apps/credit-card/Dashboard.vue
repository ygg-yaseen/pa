<script setup lang="ts">
import { Button, Select } from 'frappe-ui';
import { BarChart, ChartCard, HeatmapChart, NumberCard } from 'frappe-ui/charts';
import { List, ListCell, ListHeader, ListHeaderCell, ListRow, ListRows } from 'frappe-ui/list';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useGet } from '../../api.ts';
import AppHeader from '../../components/AppHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageState from '../../components/PageState.vue';
import { addMonths, day, dayShort, money, money0, monthShort, plural, short, thisMonth } from '../../format.ts';
import { useQuery } from '../../query.ts';
import { isMobile } from '../../session.ts';
import CardName from './CardName.vue';
import { cardOptions, cards, meta, monthOptions } from './meta.ts';
import PayDialog from './PayDialog.vue';
import StatusBadge from './StatusBadge.vue';
import { base, type Bill, colorOf } from './types.ts';

type Data = {
  totals: { spent: number; purchases: number; months: number; fees: number; emi: number; credits: number };
  byMonth: { period: string; card_id: number; card: string; color: number | null; net: number }[];
  byCategory: { category: string; net: number; count: number }[];
  categoryMonth: { period: string; category: string; net: number }[];
  merchants: { merchant: string; net: number; count: number }[];
  largest: { id: number; date: string; merchant: string; card: string; category: string; amount: number; statement_id: number }[];
  cards: { card_id: number; card: string; color: number | null; net: number; purchases: number; fees: number; largest: number }[];
  open: Pick<Bill, 'id' | 'card' | 'color' | 'period' | 'due' | 'amount' | 'status'>[];
};
const { q, set } = useQuery();
const router = useRouter();
const paying = ref<Data['open'][number]>();
const now = thisMonth();
const presets: Record<string, [label: string, from: string, to: string]> = {
  3: ['Last 3 months', addMonths(now, -2), ''], 6: ['Last 6 months', addMonths(now, -5), ''], 12: ['Last 12 months', addMonths(now, -11), ''],
  year: ['This year', `${now.slice(0, 4)}-01`, `${now.slice(0, 4)}-12`], all: ['All time', '', ''],
};
const rangeOptions = [...Object.entries(presets).map(([value, [label]]) => ({ label, value })), { label: 'Choose months', value: 'custom' }];
const range = computed(() => (q('range') === 'custom' || presets[q('range')] ? q('range') : '12'));
const scope = computed(() => {
  const [, from, to] = range.value === 'custom' ? ['', q('from'), q('to')] : presets[range.value];
  return Object.fromEntries(Object.entries({ from, to, card: q('card') }).filter(([, v]) => v));
});
const setRange = (v: unknown) => set({ range: v, from: v === 'custom' ? meta.value?.range.first : '', to: v === 'custom' ? meta.value?.range.last : '' });

const { data: d, error, loading, reload } = useGet<Data>(() => `${base}/dashboard?${new URLSearchParams(scope.value)}`);
const show = (extra: Record<string, string>) => router.push({ path: '/credit-card/transactions', query: { ...scope.value, ...extra } });

const v = computed(() => {
  if (!d.value) return null;
  const x = d.value;
  const months = [...new Set(x.byMonth.map((r) => r.period))].sort();
  const bill = (p?: string) => x.byMonth.filter((r) => r.period === p).reduce((s, r) => s + r.net, 0);
  const latest = months.at(-1), before = months.at(-2);
  const rows = [...x.byMonth].sort((a, b) => a.card_id - b.card_id);
  // Until every open card of the month before has its bill, the total is not comparable.
  const billed = (p?: string) => new Set(x.byMonth.filter((r) => r.period === p).map((r) => r.card_id));
  const waiting = [...billed(before)].filter((id) => !billed(latest).has(id) && !cards.value.find((c) => c.id === id)?.archived).length;
  const heat = x.categoryMonth.map((r) => r.net).filter((n) => n > 0).sort((a, b) => a - b);
  const order = x.byCategory.filter((c) => c.net > 0).map((c) => c.category);
  const net = new Map(x.categoryMonth.filter((r) => r.net > 0).map((r) => [r.period + r.category, r.net]));
  return {
    latest, before, waiting,
    bill: bill(latest), change: !waiting && before && bill(before) > 0 ? Math.round((bill(latest) / bill(before) - 1) * 100) : null,
    owed: x.open.reduce((s, b) => s + b.amount, 0),
    average: x.totals.months ? x.totals.spent / x.totals.months : 0,
    // Long data keeps card order, so stacks and legend never reshuffle.
    monthAxis: {
      type: 'category' as const, format: monthShort,
      // The year only where it changes, so every month keeps its label.
      echartOptions: { axisLabel: { ...roomy, formatter: (p: string) => (p === months[0] || p.endsWith('-01') ? monthShort(p) : monthShort(p).split(' ')[0]) } },
    },
    months: months.flatMap((p) => rows.filter((r) => r.period === p)),
    colors: Object.fromEntries(rows.map((r) => [r.card, { color: colorOf(r.color), format: money0 }])),
    categories: x.byCategory.filter((c) => c.net > 0),
    // One very large bill should not wash out the rest of the grid.
    heatMax: heat[Math.floor(heat.length * 0.95)] ?? 1,
    // Every month for every category, empty cells included, so both axes keep their order.
    heatRows: order.length,
    heat: order.flatMap((category) => months.map((period) => ({ period, category, net: net.get(period + category) ?? null }))),
  };
});
/** Room below the month names, or the tail of the “g” in Aug is cut off. */
const roomy = { lineHeight: 16 };
/** Short figures beside the bars, exact ones in the tooltip. */
const ranked = { net: { label: 'Billed', format: money0, echartOptions: { label: { formatter: (p: { value: [number, string] }) => short(p.value[0]) } } } };
/** Long names are cut on the axis only; the tooltip keeps them whole. */
const rankAxis = computed(() => {
  const max = isMobile.value ? 13 : 18;
  return { echartOptions: { axisLabel: { formatter: (s: string) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s) } } };
});
</script>

<template>
  <AppHeader title="Dashboard" />
  <EmptyState v-if="!meta?.range.first" icon="lucide-credit-card" title="Nothing here yet" text="Bring in your Excel workbook, or add a card and its first statement.">
    <Button label="Add a card" route="/credit-card/cards" /><Button variant="solid" label="Import workbook" route="/credit-card/import" />
  </EmptyState>
  <PageState v-else-if="!d || !v" :error="error" @retry="reload" />
  <div v-else class="page transition-opacity" :class="loading && 'opacity-60'" :aria-busy="loading">
    <div class="flex flex-wrap items-center gap-2">
      <Select class="!w-40" :model-value="range" :options="rangeOptions" aria-label="Period" @update:model-value="setRange" />
      <template v-if="range === 'custom'">
        <Select class="!w-40" :model-value="q('from')" :options="monthOptions" placeholder="From" aria-label="From month" @update:model-value="(x) => set({ from: x })" />
        <Select class="!w-40" :model-value="q('to')" :options="monthOptions" placeholder="To" aria-label="To month" @update:model-value="(x) => set({ to: x })" />
      </template>
      <Select class="!w-36" :model-value="q('card')" :options="cardOptions" aria-label="Card" @update:model-value="(x) => set({ card: x })" />
      <span class="text-sm text-ink-gray-5">By statement month</span>
    </div>

    <div class="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      <NumberCard title="To pay" :value="v.owed" :format="money0" :color="d.open.some((b) => b.status === 'overdue') ? 'var(--ink-red-7)' : undefined" />
      <NumberCard :title="v.latest ? `${monthShort(v.latest)} bills` : 'Latest bills'" :value="v.bill" :format="money0" :delta="v.change" delta-suffix="%" :delta-caption="v.waiting ? `${plural(v.waiting, 'card')} to come` : v.before ? `vs ${monthShort(v.before)}` : undefined" negative-is-better />
      <NumberCard title="Monthly average" :value="v.average" :format="money0" />
      <NumberCard title="Total billed" :value="d.totals.spent" :format="money0" />
      <NumberCard title="EMI instalments" :value="d.totals.emi" :format="money0" />
      <NumberCard title="Fees and interest" :value="d.totals.fees" :format="money0" />
    </div>

    <div class="grid gap-4 xl:grid-cols-3">
      <ChartCard class="h-80 xl:col-span-2">
        <BarChart title="Bills by month" subtitle="Select a bar to see its transactions" :data="v.months" x="period" y="net" split-by="card" stacked :series-config="v.colors"
          :x-axis="v.monthAxis" :y-axis="{ format: short }" @select="(e) => show({ from: e.row.period, to: e.row.period })" />
      </ChartCard>
      <section class="panel flex flex-col px-4 py-3 xl:h-80">
        <div class="flex items-center justify-between gap-2"><h2 class="text-base">Open statements</h2>
          <RouterLink v-if="d.open.length > 5" class="rounded-4 text-sm max-xl:hidden text-ink-gray-6 hover:text-ink-gray-9 focus-visible:focus-ring" :to="{ path: '/credit-card/statements', query: { status: 'open', ...(q('card') && { card: q('card') }) } }">View all {{ d.open.length }}</RouterLink></div>
        <p v-if="!d.open.length" class="flex flex-1 flex-col items-center justify-center gap-2 py-4 text-base text-ink-gray-6"><span class="lucide-circle-check size-6 text-ink-green-6" aria-hidden="true" />All statements are paid</p>
        <ul v-else class="mt-1 flex-1 divide-y divide-outline-gray-1 overflow-y-auto">
          <li v-for="b in d.open" :key="b.id" class="flex items-center gap-3 py-2">
            <RouterLink class="min-w-0 flex-1" :to="`/credit-card/statements/${b.id}`"><span class="flex"><CardName class="text-base-medium" :name="b.card" :color="b.color" /></span>
              <span class="mt-0.5 block truncate text-sm text-ink-gray-5"><template v-if="b.due"><span :class="b.status === 'overdue' && 'text-ink-red-6'">{{ b.status === 'overdue' ? 'Was due' : 'Due' }} {{ dayShort(b.due) }}</span> · </template>{{ monthShort(b.period) }}</span></RouterLink>
            <span class="text-base-medium tabular-nums">{{ money0(b.amount) }}</span>
            <Button label="Mark paid" @click="paying = b" />
          </li>
        </ul>
      </section>
    </div>

    <div class="grid gap-4 xl:grid-cols-2">
      <ChartCard class="h-[26rem]">
        <BarChart horizontal title="Spending by category" :data="v.categories" x="category" y="net" :series-config="ranked" show-data-labels :x-axis="rankAxis" :y-axis="{ format: short }"
          :tooltip-columns="[{ name: 'count', label: 'Entries' }]" @select="(e) => show({ category: e.row.category })" />
      </ChartCard>
      <ChartCard class="h-[26rem]">
        <BarChart horizontal title="Top merchants" :data="d.merchants" x="merchant" y="net" :series-config="ranked" show-data-labels :x-axis="rankAxis" :y-axis="{ format: short }"
          :tooltip-columns="[{ name: 'count', label: 'Purchases' }]" @select="(e) => show({ merchant: e.row.merchant })" />
      </ChartCard>
    </div>

    <ChartCard class="!overflow-x-auto">
      <div class="min-w-[44rem]" :style="{ height: `${v.heatRows * 28 + 90}px` }">
        <HeatmapChart title="Category by month" subtitle="Select a cell to see its transactions" :data="v.heat" x="period" y="category" value="net" :max="v.heatMax" :min="0" show-data-labels :format="short"
          :x-axis="{ format: monthShort }" :echart-options="{ xAxis: { axisLabel: roomy } }" @select="(e) => show({ category: e.row.category, from: e.row.period, to: e.row.period })" />
      </div>
    </ChartCard>

    <div class="grid items-start gap-4 xl:grid-cols-2">
      <section class="panel px-4 py-3"><h2 class="mb-1 text-base">Card comparison</h2>
        <List :columns="{ base: ['minmax(0,1fr)', '6rem', '5rem'], sm: ['minmax(0,1fr)', '6rem', '4rem', '5rem', '6rem'] }" class="-mx-2 list-row-px-2">
          <ListHeader><ListHeaderCell>Card</ListHeaderCell><ListHeaderCell class="justify-end">Billed</ListHeaderCell><ListHeaderCell class="justify-end max-sm:hidden">Charges</ListHeaderCell><ListHeaderCell class="justify-end">Fees</ListHeaderCell><ListHeaderCell class="justify-end max-sm:hidden">Largest</ListHeaderCell></ListHeader>
          <ListRows v-slot="{ item: c }" :items="d.cards" row-key="card_id"><ListRow class="h-10 text-base tabular-nums" @click="show({ card: String(c.card_id) })">
            <ListCell><CardName :name="c.card" :color="c.color" /></ListCell><ListCell class="justify-end">{{ money0(c.net) }}</ListCell><ListCell class="justify-end max-sm:hidden">{{ c.purchases }}</ListCell><ListCell class="justify-end">{{ money0(c.fees) }}</ListCell><ListCell class="justify-end max-sm:hidden">{{ money0(c.largest) }}</ListCell></ListRow></ListRows>
        </List></section>
      <section class="panel px-4 py-3"><h2 class="mb-1 text-base">Largest charges</h2>
        <List :columns="['minmax(0,1fr)', '7rem']" class="-mx-2 list-row-px-2">
          <ListRows v-slot="{ item: t }" :items="d.largest"><ListRow class="py-2" :route="`/credit-card/statements/${t.statement_id}`">
            <ListCell><div class="min-w-0"><p class="truncate text-base-medium">{{ t.merchant }}</p><p class="mt-0.5 text-sm text-ink-gray-5">{{ day(t.date) }} · {{ t.card }}</p></div></ListCell>
            <ListCell class="justify-end text-base tabular-nums">{{ money(t.amount) }}</ListCell></ListRow></ListRows>
        </List></section>
    </div>
  </div>
  <PayDialog v-if="paying" :bill="paying" @close="paying = undefined" @done="reload" />
</template>
