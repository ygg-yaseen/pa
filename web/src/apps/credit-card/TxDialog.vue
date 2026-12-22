<script setup lang="ts">
import { Button, Checkbox, Combobox, DatePicker, dialog, TabButtons, TextInput, toast } from 'frappe-ui';
import { computed, reactive, useTemplateRef } from 'vue';
import { patch, post } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { money, thisMonth, today } from '../../format.ts';
import { categories, num, reloadMeta } from './meta.ts';
import { base, type Kind, kindName, type Tx } from './types.ts';

const props = defineProps<{ tx?: Tx; statement: number; period?: string }>();
const emit = defineEmits<{ close: []; done: [] }>();
const t = props.tx;
const merchantField = useTemplateRef<{ focus: () => void }>('merchantField');
const form = reactive({
  kind: (t?.kind ?? 'debit') as Kind, merchant: t?.merchant ?? '', amount: t ? String(t.amount) : '',
  date: t?.date ?? (!props.period || props.period === thisMonth() ? today() : `${props.period}-01`),
  category: t?.category ?? '', location: t?.location ?? '', reference: t?.reference ?? '', note: t?.note ?? '', counted: t?.counted ?? true,
});
const options = computed(() => [
  ...[...new Set([...categories.value, form.category])].filter(Boolean).map((c) => ({ label: c, value: c })),
  { type: 'custom' as const, key: 'new', label: 'Use as a new category', icon: 'lucide-plus', condition: ({ query }: { query: string }) => Boolean(query.trim()) && !categories.value.some((c) => c.toLowerCase() === query.trim().toLowerCase()), onClick: ({ query }: { query: string }) => { form.category = query.trim().slice(0, 60); } },
]);

async function run() {
  if (!form.date) throw new Error('Choose a date');
  if (form.kind !== 'payment' && !form.category) throw new Error('Choose a category');
  const { kind, date, merchant, location, reference, note, counted } = form;
  const body = { kind, date, merchant, location, reference, note, counted: kind === 'payment' || counted, amount: num(form.amount), category: kind === 'payment' ? 'Payment' : form.category };
  if (t) await patch(`${base}/transactions/${t.id}`, body);
  else await post(`${base}/statements/${props.statement}/transactions`, [body]);
  if (t) toast.success('Saved');
  if (!categories.value.includes(body.category)) await reloadMeta();
  emit('done');
  if (t) return;
  Object.assign(form, { merchant: '', amount: '', category: '', location: '', reference: '', note: '', counted: true });
  merchantField.value?.focus();
  return `Added ${merchant}, ${money(body.amount ?? 0)}`; // stay open for the next one
}
// The form stays open behind the question, so Cancel returns to it.
const remove = (close: () => void) => dialog.danger({
  title: 'Delete this transaction?', message: `${t!.merchant}, ${money(t!.amount)}`,
  onConfirm: async () => { await post(`${base}/transactions/bulk`, { action: 'delete', ids: [t!.id] }); toast.success('Deleted'); emit('done'); close(); },
});
</script>
<template>
  <FormDialog :title="t ? 'Edit transaction' : 'Add transaction'" :submit="t ? 'Save' : 'Add'" size="xl" :run="run" @close="emit('close')">
    <TabButtons v-model="form.kind" fluid :options="(Object.keys(kindName) as Kind[]).map((k) => ({ label: kindName[k], value: k }))" />
    <TextInput ref="merchantField" v-model="form.merchant" :autofocus="!t" label="Merchant or description" maxlength="200" required />
    <div class="grid gap-4 sm:grid-cols-2">
      <TextInput v-model="form.amount" label="Amount (₹)" type="number" step="0.01" min="0" required />
      <DatePicker v-model="form.date" label="Date" format="D MMM YYYY" required />
      <Combobox v-if="form.kind !== 'payment'" v-model="form.category" label="Category" placeholder="Pick or type your own" :options="options" open-on-click required />
      <TextInput v-model="form.location" label="City" maxlength="100" />
      <TextInput v-model="form.reference" label="Reference" maxlength="100" />
      <TextInput v-model="form.note" label="Note" maxlength="500" />
    </div>
    <div class="min-h-11">
      <Checkbox v-if="form.kind !== 'payment'" v-model="form.counted" label="Count in the statement total" :description="form.kind === 'credit' ? 'Refunds, cashback and waivers are taken off the total' : 'Turn off for a purchase that was converted to EMI'" />
      <p v-else class="text-p-sm text-ink-gray-6">Payments settle the previous bill, so they are not added to this one.</p>
    </div>
    <p v-if="t?.bank_category" class="text-sm text-ink-gray-5">Bank’s category: {{ t.bank_category }}</p>
    <template v-if="t" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
  </FormDialog>
</template>
