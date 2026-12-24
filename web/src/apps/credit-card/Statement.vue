<script setup lang="ts">
import { Button, DatePicker, dialog, Textarea, TextInput, toast } from 'frappe-ui';
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { del, patch, useGet } from '../../api.ts';
import AppHeader from '../../components/AppHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormDialog from '../../components/FormDialog.vue';
import PageState from '../../components/PageState.vue';
import { day, dayShort, money, month, monthShort, plural } from '../../format.ts';
import CardName from './CardName.vue';
import { markUnpaid } from './markUnpaid.ts';
import { num, reloadMeta } from './meta.ts';
import PasteDialog from './PasteDialog.vue';
import PayDialog from './PayDialog.vue';
import StatusBadge from './StatusBadge.vue';
import TxDialog from './TxDialog.vue';
import TxList from './TxList.vue';
import { base, type Bill, type Tx } from './types.ts';

const { id } = useRoute().params;
const router = useRouter();
const { data: s, error, reload } = useGet<Bill & { transactions: Tx[] }>(() => `${base}/statements/${id}`);
const open = ref<'add' | 'paste' | 'edit' | 'pay'>();
const editing = ref<Tx>();
const out = computed(() => s.value?.transactions.filter((t) => !t.counted).length ?? 0);
const form = reactive({ statement_date: '', due_date: '', amount_override: '', min_due: '', paid_on: '', paid_amount: '', notes: '' });
function edit() {
  const x = s.value!;
  const str = (n: number | null) => (n === null ? '' : String(n));
  Object.assign(form, { statement_date: x.statement_date ?? '', due_date: x.due_date ?? '', amount_override: str(x.amount_override), min_due: str(x.min_due), paid_on: x.paid_on ?? '', paid_amount: str(x.paid_amount), notes: x.notes ?? '' });
  open.value = 'edit';
}
async function save() {
  await patch(`${base}/statements/${s.value!.id}`, { statement_date: form.statement_date, due_date: form.due_date, notes: form.notes, amount_override: num(form.amount_override), min_due: num(form.min_due), paid_on: form.paid_on, paid_amount: form.paid_on ? num(form.paid_amount) : null });
  toast.success('Saved'); await reload();
}
function remove(close: () => void) {
  const x = s.value!;
  dialog.danger({ title: 'Delete this statement?', message: `${x.card}, ${month(x.period)} and its ${plural(x.transactions.length, 'transaction')} are erased. This cannot be undone.`,
    onConfirm: async () => { await del(`${base}/statements/${x.id}`); toast.success('Statement deleted'); close(); await reloadMeta(); await router.push('/credit-card/statements'); } });
}
</script>
<template>
  <AppHeader :title="s ? `${s.card}, ${monthShort(s.period)}` : 'Statement'" :parent="{ label: 'Statements', route: '/credit-card/statements' }">
    <template v-if="s"><Button icon-left="lucide-pencil" label="Edit" @click="edit" /><Button v-if="s.paid_on" label="Mark as not paid" @click="markUnpaid(s.id, reload)" /><Button v-else-if="s.status !== 'nothing due'" variant="solid" label="Mark as paid" @click="open = 'pay'" /></template>
    <template #mobile><Button v-if="s" variant="ghost" icon="lucide-pencil" label="Edit details" @click="edit" /></template>
  </AppHeader>
  <PageState v-if="!s" :error="error" @retry="reload" />
  <div v-else class="page">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div><p class="text-base text-ink-gray-6"><CardName :name="`${s.card}${s.last4 ? ` •••• ${s.last4}` : ''}`" :color="s.color" /> · {{ month(s.period) }}</p>
        <p class="mt-2 flex flex-wrap items-center gap-3"><span class="text-7xl-semibold leading-none">{{ money(s.amount) }}</span><StatusBadge :value="s.status" /></p>
        <p v-if="s.amount_override !== null" class="mt-1 text-sm text-ink-gray-5">Entered by you. Transactions add up to {{ money(s.computed) }}</p></div>
      <Button v-if="s.paid_on" class="md:hidden" label="Mark as not paid" @click="markUnpaid(s.id, reload)" />
      <Button v-else-if="s.status !== 'nothing due'" class="md:hidden" variant="solid" label="Mark as paid" @click="open = 'pay'" />
    </div>
    <dl class="grid grid-cols-2 gap-4 border-y border-outline-gray-1 py-4 lg:grid-cols-4">
      <div v-for="[k, x] in [['Statement date', day(s.statement_date)], ['Due date', day(s.due)], ['Minimum due', s.min_due === null ? '–' : money(s.min_due)], ['Paid', s.paid_on ? `${money(s.paid_amount ?? 0)} on ${dayShort(s.paid_on)}` : 'Not yet']]" :key="k"><dt class="text-sm text-ink-gray-5">{{ k }}</dt><dd class="mt-1 text-base-medium">{{ x }}</dd></div>
    </dl>
    <p v-if="s.notes" class="whitespace-pre-line text-p-base text-ink-gray-7">{{ s.notes }}</p>
    <section>
      <div class="mb-2 flex flex-wrap items-center gap-2"><h2 class="text-lg-semibold">{{ plural(s.transactions.length, 'transaction') }}</h2><span v-if="out" class="text-base text-ink-gray-5">{{ out }} not counted</span>
        <span class="ms-auto flex gap-2"><Button icon-left="lucide-clipboard-paste" label="Paste rows" @click="open = 'paste'" /><Button icon-left="lucide-plus" label="Add" @click="open = 'add'" /></span></div>
      <TxList v-if="s.transactions.length" class="-mx-3" :rows="s.transactions" @open="(t) => (editing = t)" />
      <EmptyState v-else icon="lucide-receipt-text" title="No transactions yet" text="Add them one at a time, or copy the rows from your statement or a spreadsheet and paste them." />
    </section>
    <PayDialog v-if="open === 'pay'" :bill="s" @close="open = undefined" @done="reload" />
    <TxDialog v-if="open === 'add'" :statement="s.id" :period="s.period" @close="open = undefined" @done="reload" />
    <TxDialog v-if="editing" :key="editing.id" :tx="editing" :statement="s.id" @close="editing = undefined" @done="reload" />
    <PasteDialog v-if="open === 'paste'" :statement="s.id" @close="open = undefined" @done="reload(); reloadMeta()" />
    <FormDialog v-if="open === 'edit'" title="Statement details" submit="Save" size="xl" :run="save" @close="open = undefined">
      <div class="grid gap-4 sm:grid-cols-2">
        <DatePicker v-model="form.statement_date" label="Statement date" format="D MMM YYYY" clearable />
        <DatePicker v-model="form.due_date" label="Due date" format="D MMM YYYY" :description="!s.due_date && s.due ? `Empty means ${day(s.due)}, from the card’s due day` : undefined" clearable />
        <TextInput v-model="form.amount_override" label="Amount due (₹)" type="number" step="0.01" :description="`Leave empty to use ${money(s.computed)}`" />
        <TextInput v-model="form.min_due" label="Minimum due (₹)" type="number" step="0.01" min="0" />
        <DatePicker v-model="form.paid_on" label="Paid on" format="D MMM YYYY" description="Empty means not paid" clearable />
        <TextInput v-model="form.paid_amount" label="Amount paid (₹)" type="number" step="0.01" min="0" />
      </div>
      <Textarea v-model="form.notes" label="Notes" :rows="2" maxlength="1000" />
      <template #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
    </FormDialog>
  </div>
</template>
