<script setup lang="ts">
import { Button, dialog, Select, toast } from 'frappe-ui';
import { computed, ref, useTemplateRef, watch } from 'vue';
import { post, useGet } from '../../api.ts';
import PageState from '../../components/PageState.vue';
import { money, plural } from '../../format.ts';
import { categories } from './meta.ts';
import NoTransactions from './NoTransactions.vue';
import TxDialog from './TxDialog.vue';
import TxList, { type Sort } from './TxList.vue';
import { base, type Tx } from './types.ts';

type Page = { rows: Tx[]; count: number; net: number; debits: number; credits: number; payments: number };
const props = defineProps<{ filter: string; version: number; selecting?: boolean; summary?: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const SIZE = 50;
const order = ref<Sort>({ sort: 'date', dir: 'desc' });
const page = ref(1);
const selection = ref<string[]>([]);
const editing = ref<Tx>();
// A new filter keeps the sort order, but starts again from the first page with nothing ticked.
watch(() => props.filter, () => { page.value = 1; selection.value = []; });
watch(order, () => { page.value = 1; });
watch(() => props.selecting, () => { selection.value = []; });
const { data, error, loading, reload } = useGet<Page>(() => `${base}/transactions?${props.filter}&sort=${order.value.sort}&dir=${order.value.dir}&page=${page.value}&size=${SIZE}&_=${props.version}`);
const list = useTemplateRef<HTMLElement>('list');
function turn(by: number) { page.value += by; list.value?.scrollIntoView({ block: 'start' }); }
const pages = computed(() => Math.ceil((data.value?.count ?? 0) / SIZE));

async function bulk(body: object, done: string) {
  await post(`${base}/transactions/bulk`, { ...body, ids: selection.value.map(Number) });
  toast.success(done); selection.value = []; page.value = 1; emit('changed');
}
const quick = (body: object, done: string) => bulk(body, done).catch((e) => toast.error(e.message));
const remove = () => dialog.danger({ title: `Delete ${plural(selection.value.length, 'transaction')}?`, message: 'This cannot be undone.', onConfirm: () => bulk({ action: 'delete' }, 'Deleted') });
</script>
<template>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <NoTransactions v-else-if="!data.count" :filtered="Boolean(filter)" />
  <div v-else ref="list" :aria-busy="loading" class="scroll-mt-16 transition-opacity" :class="loading && 'opacity-60'">
    <p v-if="summary" class="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-base text-ink-gray-6 tabular-nums"><span class="text-base-medium text-ink-gray-8">{{ plural(data.count, 'transaction') }}</span><span>Net billed <b class="text-ink-gray-8">{{ money(data.net) }}</b></span><span>Charges {{ money(data.debits) }}</span><span>Credits {{ money(data.credits) }}</span><span v-if="data.payments">Bill payments {{ money(data.payments) }}</span></p>
    <TxList :class="summary && '-mx-3'" v-model:order="order" v-model:selection="selection" :rows="data.rows" show-card sortable :selectable="selecting" @open="(t) => { if (!selecting) editing = t; }" />
    <div v-if="pages > 1" class="mt-3 flex items-center justify-center gap-3 text-base text-ink-gray-6"><Button label="Previous" :disabled="page <= 1" @click="turn(-1)" />Page {{ page }} of {{ pages }}<Button label="Next" :disabled="page >= pages" @click="turn(1)" /></div>
  </div>
  <div v-if="selection.length" class="sticky bottom-4 z-10 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-5 border border-outline-gray-1 bg-surface-elevation-3 p-2 shadow-lg" role="region" aria-label="Selected transactions">
    <span class="px-2 text-base-medium">{{ selection.length }} selected</span>
    <Select class="!w-44" :model-value="null" placeholder="Change category" :options="categories" aria-label="Change category" @update:model-value="(c) => quick({ action: 'category', category: c }, 'Category changed')" />
    <Button label="Count" tooltip="Include in statement totals" @click="quick({ action: 'counted', counted: true }, 'Counted in totals')" />
    <Button label="Don’t count" tooltip="Leave out of statement totals" @click="quick({ action: 'counted', counted: false }, 'Left out of totals')" />
    <Button theme="red" icon-left="lucide-trash-2" label="Delete" @click="remove" />
  </div>
  <TxDialog v-if="editing" :tx="editing" :statement="editing.statement_id" @close="editing = undefined" @done="emit('changed')" />
</template>
