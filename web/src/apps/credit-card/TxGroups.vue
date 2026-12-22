<script setup lang="ts">
import { List, ListCell, ListHeader, ListHeaderCell, ListRow, ListRows } from 'frappe-ui/list';
import { ref } from 'vue';
import { useGet } from '../../api.ts';
import PageState from '../../components/PageState.vue';
import { day, money, month } from '../../format.ts';
import NoTransactions from './NoTransactions.vue';
import TxPage from './TxPage.vue';
import { base, type GroupKey, GROUPS, type Kind, kindName } from './types.ts';

type Group = { key: string; label: string; count: number; net: number; gross: number; first: string; last: string };
const props = defineProps<{ by: GroupKey; filter: string; version: number }>();
const emit = defineEmits<{ changed: [] }>();
const { data, error, reload } = useGet<Group[]>(() => `${base}/transactions/groups?by=${props.by}&${props.filter}&_=${props.version}`);
const open = ref<string | null>(null);
const name = (g: Group) => (props.by === 'period' ? month(g.key) : props.by === 'kind' ? kindName[g.key as Kind] : g.label || 'Not given');
function narrow(g: Group) {
  const p = new URLSearchParams(props.filter);
  if (props.by === 'period') { p.set('from', g.key); p.set('to', g.key); } else p.set(props.by, g.key);
  return p.toString();
}
</script>
<template>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <NoTransactions v-else-if="!data.length" :filtered="Boolean(filter)" />
  <List v-else :columns="{ base: ['1rem', 'minmax(0,1fr)', '3rem', '8rem'], lg: ['1rem', 'minmax(0,1fr)', '7rem', '15rem', '10rem'] }" class="-mx-3 list-row-px-3">
    <ListHeader><ListHeaderCell /><ListHeaderCell>{{ GROUPS[by] }}</ListHeaderCell><ListHeaderCell class="justify-end"><span class="max-lg:hidden">Transactions</span><span class="lg:hidden">No.</span></ListHeaderCell><ListHeaderCell class="justify-end max-lg:hidden">Dates</ListHeaderCell><ListHeaderCell class="justify-end">Billed</ListHeaderCell></ListHeader>
    <ListRows v-slot="{ item: g }" :items="data" row-key="key">
      <ListRow class="h-11 text-base tabular-nums" :aria-expanded="open === g.key" @click="open = open === g.key ? null : g.key">
        <ListCell><span :class="['lucide-chevron-right size-4 text-ink-gray-5 transition-transform', open === g.key && 'rotate-90']" /></ListCell>
        <ListCell><span class="truncate text-base-medium">{{ name(g) }}</span></ListCell>
        <ListCell class="justify-end text-ink-gray-6">{{ g.count }}</ListCell>
        <ListCell class="justify-end text-ink-gray-6 max-lg:hidden">{{ g.first === g.last ? day(g.first) : `${day(g.first)} – ${day(g.last)}` }}</ListCell>
        <ListCell class="justify-end text-base-medium">{{ by === 'kind' && g.key === 'payment' ? `${money(g.gross)} paid` : money(g.net) }}</ListCell>
      </ListRow>
      <div v-if="open === g.key" class="mx-3 mb-3 mt-1 rounded-4 border border-outline-gray-1 px-1 pb-2 lg:ms-9"><TxPage :filter="narrow(g)" :version="version" @changed="emit('changed')" /></div>
    </ListRows>
  </List>
</template>
