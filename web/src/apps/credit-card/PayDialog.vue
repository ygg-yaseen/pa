<script setup lang="ts">
import { DatePicker, TextInput, toast } from 'frappe-ui';
import { ref } from 'vue';
import { patch } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { money, month, today } from '../../format.ts';
import { num } from './meta.ts';
import { base, type Bill } from './types.ts';

const props = defineProps<{ bill: Pick<Bill, 'id' | 'card' | 'period' | 'amount'> }>();
const emit = defineEmits<{ close: []; done: [] }>();
const on = ref(today());
const amount = ref(Math.max(props.bill.amount, 0).toFixed(2));
async function run() {
  if (!on.value) throw new Error('Choose the date you paid');
  await patch(`${base}/statements/${props.bill.id}`, { paid_on: on.value, paid_amount: num(amount.value) });
  toast.success(`${props.bill.card}, ${month(props.bill.period)} marked as paid`);
  emit('done');
}
</script>
<template>
  <FormDialog title="Mark as paid" submit="Mark as paid" size="md" :run="run" @close="emit('close')">
    <p class="text-p-base text-ink-gray-7">{{ bill.card }}, {{ month(bill.period) }} statement: <b class="text-ink-gray-9">{{ money(bill.amount) }}</b></p>
    <div class="grid gap-4 sm:grid-cols-2">
      <DatePicker v-model="on" label="Paid on" format="D MMM YYYY" required />
      <TextInput v-model="amount" label="Amount paid (₹)" type="number" step="0.01" min="0" required />
    </div>
  </FormDialog>
</template>
