<script setup lang="ts">
import { Button, Checkbox, Select, Textarea, toast } from 'frappe-ui';
import { computed, ref } from 'vue';
import { post } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { day, money, plural } from '../../format.ts';
import { isNarrow } from '../../session.ts';
import { categories } from './meta.ts';
import { base, type Kind, kindName, type NewTx } from './types.ts';

const props = defineProps<{ statement: number }>();
const emit = defineEmits<{ close: []; done: [] }>();
const text = ref('');
const rows = ref<NewTx[]>();
const skipped = ref<string[]>([]);
const total = computed(() => (rows.value ?? []).reduce((s, r) => s + (!r.counted || r.kind === 'payment' ? 0 : r.kind === 'debit' ? r.amount : -r.amount), 0));
/** One line per row on a wide screen; on a narrow one the choices sit under the merchant and amount. */
const cols = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-3 py-2 lg:grid-cols-[5.5rem_minmax(0,1fr)_6.5rem_10rem_9rem_2.5rem]';
const kinds = (Object.keys(kindName) as Kind[]).map((k) => ({ label: kindName[k], value: k }));
async function run() {
  if (!rows.value) {
    const r = await post<{ rows: NewTx[]; skipped: string[] }>(`${base}/parse`, { text: text.value });
    if (!r.rows.length) throw new Error('No transactions found. Each row needs a date, a description and an amount.');
    rows.value = r.rows; skipped.value = r.skipped;
    return ''; // stay open for the review
  }
  await post(`${base}/statements/${props.statement}/transactions`, rows.value);
  toast.success(`Added ${plural(rows.value.length, 'transaction')}`);
  emit('done');
}
</script>
<template>
  <FormDialog :title="rows ? `Review ${plural(rows.length, 'transaction')}` : 'Paste rows'" :submit="rows ? `Add ${plural(rows.length, 'transaction')}` : 'Review'" size="4xl" :run="run" @close="emit('close')">
    <template v-if="!rows">
      <p class="text-p-base text-ink-gray-6">Copy rows from Excel, Google Sheets or a CSV file. Columns can be in any order as long as each row starts with a date (day first).</p>
      <Textarea v-model="text" aria-label="Rows" autofocus :rows="10" class="font-mono" placeholder="05/12/2026	MERCHANT NAME	CITY	1,250.00	Debit" required />
    </template>
    <template v-else>
      <div class="max-h-[50vh] divide-y divide-outline-gray-1 overflow-y-auto rounded-4 border border-outline-gray-1 text-base">
        <div v-if="!isNarrow" :class="[cols, 'sticky top-0 z-[1] bg-surface-elevation-1 text-sm text-ink-gray-5']"><span>Date</span><span>Merchant</span><span class="text-end">Amount</span><span>Category</span><span>Type</span><span>Count</span></div>
        <div v-for="(r, i) in rows" :key="i" :class="[cols, !r.counted && 'text-ink-gray-5']">
          <span class="max-lg:hidden">{{ day(r.date) }}</span>
          <div class="min-w-0 break-words">{{ r.merchant }}<p class="text-sm text-ink-gray-5">{{ [isNarrow && day(r.date), r.location].filter(Boolean).join(' · ') }}</p></div>
          <div class="justify-items-end text-end tabular-nums max-lg:grid max-lg:gap-1">{{ money(r.amount) }}<Checkbox v-if="isNarrow" v-model="r.counted" label="Count" /></div>
          <div class="col-span-2 grid grid-cols-2 gap-2 lg:contents">
            <Select v-model="r.category" class="w-full" :options="categories" :aria-label="`Category of ${r.merchant}`" />
            <Select v-model="r.kind" class="w-full" :options="kinds" :aria-label="`Type of ${r.merchant}`" />
          </div>
          <Checkbox v-if="!isNarrow" v-model="r.counted" :aria-label="`Count ${r.merchant} in the total`" />
        </div>
      </div>
      <p class="text-base">These add <b>{{ money(total) }}</b> to the statement.</p>
      <details v-if="skipped.length" class="text-sm text-ink-gray-6"><summary>{{ plural(skipped.length, 'line') }} skipped (no date or amount)</summary><p v-for="(x, i) in skipped" :key="i" class="mt-1">{{ x }}</p></details>
    </template>
    <template v-if="rows" #extra><Button variant="ghost" icon-left="lucide-arrow-left" label="Back" @click="rows = undefined" /></template>
  </FormDialog>
</template>
