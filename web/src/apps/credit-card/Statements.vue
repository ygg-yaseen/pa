<script setup lang="ts">
import { Button, Select, TabButtons } from 'frappe-ui';
import { List, ListCell, ListGroup, ListRow, ListRows } from 'frappe-ui/list';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { post, useGet } from '../../api.ts';
import AppHeader from '../../components/AppHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormDialog from '../../components/FormDialog.vue';
import PageState from '../../components/PageState.vue';
import { day, dayShort, money, month, plural, thisMonth } from '../../format.ts';
import { useQuery } from '../../query.ts';
import CardName from './CardName.vue';
import { markUnpaid } from './markUnpaid.ts';
import { cardOptions, cards, monthOptions, reloadMeta } from './meta.ts';
import PayDialog from './PayDialog.vue';
import StatusBadge from './StatusBadge.vue';
import { base, type Bill } from './types.ts';

const router = useRouter();
const { data, error, reload } = useGet<Bill[]>(() => `${base}/statements`);
const { q, set } = useQuery();
const card = computed(() => q('card'));
const status = computed(() => (['open', 'paid'].includes(q('status')) ? q('status') : 'all'));
const paying = ref<Bill>();
const adding = ref(false);
const usable = computed(() => cards.value.filter((c) => !c.archived).map((c) => ({ label: c.name, value: String(c.id) })));
const form = ref({ card: '', period: thisMonth() });
const months = computed(() => {
  const list = (data.value ?? []).filter((b) => (!card.value || b.card_id === Number(card.value)) && (status.value === 'all' || (status.value === 'open' ? b.status === 'unpaid' || b.status === 'overdue' : b.status === 'paid')));
  return [...new Set(list.map((b) => b.period))].map((p) => { const rows = list.filter((b) => b.period === p); return { period: p, rows, total: rows.reduce((s, b) => s + b.amount, 0) }; });
});
/** Offers the first card still without this month's statement. */
function start() {
  const period = thisMonth();
  const has = new Set(data.value?.filter((b) => b.period === period).map((b) => String(b.card_id)));
  form.value = { period, card: card.value || (usable.value.find((c) => !has.has(c.value)) ?? usable.value[0])?.value || '' };
  adding.value = true;
}
async function create() {
  const { id } = await post<{ id: number }>(`${base}/statements`, { card_id: Number(form.value.card), period: form.value.period });
  await reloadMeta();
  await router.push(`/credit-card/statements/${id}`);
}
</script>
<template>
  <AppHeader title="Statements"><Button variant="solid" icon-left="lucide-plus" label="Add" :disabled="!usable.length" @click="start" /></AppHeader>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <div v-else class="page">
    <div class="flex flex-wrap items-center gap-2">
      <TabButtons :model-value="status" :options="[{ label: 'All', value: 'all' }, { label: 'To pay', value: 'open' }, { label: 'Paid', value: 'paid' }]" @update:model-value="(x) => set({ status: x === 'all' ? '' : x })" />
      <Select :model-value="card" class="!w-36" :options="cardOptions" aria-label="Card" @update:model-value="(x) => set({ card: x })" />
    </div>
    <EmptyState v-if="!months.length" icon="lucide-receipt-text" :title="!data.length ? 'No statements yet' : status === 'open' ? 'Nothing to pay' : 'No statements match'" :text="usable.length ? undefined : 'Add a card first.'"><Button v-if="!usable.length" label="Go to cards" route="/credit-card/cards" /></EmptyState>
    <List v-else :columns="{ base: ['minmax(0,1fr)', '7.5rem', '5.5rem'], lg: ['minmax(0,1fr)', '11rem', '9rem', '7rem', '6rem'] }" class="-mx-2 list-row-px-2">
      <ListGroup v-for="m in months" :key="m.period" class="mb-5">
        <template #label>
          <div class="grid flex-1 grid-cols-[minmax(0,1fr)_7.5rem_5.5rem] gap-2 border-b border-outline-gray-1 pb-1.5 lg:grid-cols-[minmax(0,1fr)_9rem_7rem_6rem]">
            <span class="text-base-semibold text-ink-gray-8">{{ month(m.period) }}</span><span class="text-end text-base-medium tabular-nums text-ink-gray-6">{{ money(m.total) }}</span>
          </div>
        </template>
        <ListRows v-slot="{ item: b }" :items="m.rows" row-key="id">
          <ListRow class="group/row min-h-12 rounded-4 py-1.5 hover:bg-surface-gray-1">
            <RouterLink class="absolute inset-0 rounded-4 focus-visible:focus-ring" :to="`/credit-card/statements/${b.id}`" :aria-label="`${b.card}, ${month(b.period)}`" />
            <ListCell><div class="min-w-0"><CardName class="text-base-medium" :name="b.card" :color="b.color" /><p class="mt-0.5 text-sm text-ink-gray-5">{{ plural(b.tx_count, 'transaction') }}</p></div></ListCell>
            <ListCell class="text-base text-ink-gray-6 max-lg:hidden">{{ b.paid_on ? `Paid ${day(b.paid_on)}` : b.due_date ? `Due ${day(b.due_date)}` : '' }}</ListCell>
            <ListCell class="justify-end"><div class="text-end"><p class="text-base-medium tabular-nums">{{ money(b.amount) }}</p><StatusBadge class="mt-1 lg:hidden" :value="b.status" /></div></ListCell>
            <ListCell class="max-lg:hidden lg:ps-4"><StatusBadge :value="b.status" /></ListCell>
            <ListCell class="justify-end">
              <template v-if="b.paid_on">
                <span class="text-sm text-ink-gray-5 lg:hidden">{{ dayShort(b.paid_on) }}</span>
                <Button class="relative transition-opacity focus-visible:opacity-100 group-hover/row:opacity-100 max-lg:hidden [@media(hover:hover)]:opacity-0" variant="ghost" label="Undo" tooltip="Mark as not paid" @click="markUnpaid(b.id, reload)" />
              </template>
              <Button v-else-if="b.status !== 'nothing due'" class="relative" label="Mark paid" @click="paying = b" />
            </ListCell>
          </ListRow>
        </ListRows>
      </ListGroup>
    </List>
  </div>
  <PayDialog v-if="paying" :bill="paying" @close="paying = undefined" @done="reload" />
  <FormDialog v-if="adding" title="Add statement" submit="Create" size="md" :run="create" @close="adding = false">
    <div class="grid gap-4 sm:grid-cols-2"><Select v-model="form.card" label="Card" :options="usable" required /><Select v-model="form.period" label="Statement month" :options="monthOptions" required /></div>
    <p class="text-p-sm text-ink-gray-6">You can add its transactions on the next screen.</p>
  </FormDialog>
</template>
