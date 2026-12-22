<script setup lang="ts">
import { Button, ErrorMessage, toast } from 'frappe-ui';
import { List, ListCell, ListHeader, ListHeaderCell, ListRow, ListRows } from 'frappe-ui/list';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { post } from '../../api.ts';
import AppHeader from '../../components/AppHeader.vue';
import { day, money, month, plural } from '../../format.ts';
import { reloadMeta } from './meta.ts';
import StatusBadge from './StatusBadge.vue';
import { base } from './types.ts';

type Found = { card: string; period: string; computed: number; sheet_total: number | null; paid_on: string | null; count: number; left_out: number; exists: boolean };
const router = useRouter();
const file = ref<File>();
const found = ref<Found[]>();
const error = ref('');
const busy = ref(false);
const over = ref(false);
const fresh = computed(() => found.value?.filter((s) => !s.exists) ?? []);
async function run(commit: boolean) {
  busy.value = true; error.value = '';
  try {
    const r = await post<Found[]>(`${base}/import${commit ? '?commit=1' : ''}`, new Blob([file.value!]));
    if (commit) { await reloadMeta(); toast.success('Import finished'); await router.push('/credit-card?range=all'); } else found.value = r;
  } catch (e) { error.value = (e as Error).message; found.value = undefined; } finally { busy.value = false; }
}
function choose(f?: File | null) { over.value = false; if (f) { file.value = f; void run(false); } }
function picked(e: Event) { const i = e.target as HTMLInputElement; choose(i.files?.[0]); i.value = ''; }
</script>
<template>
  <AppHeader title="Import"><Button v-if="found" variant="solid" label="Import" :loading="busy" :disabled="!fresh.length" @click="run(true)" /></AppHeader>
  <div class="page">
    <p class="text-p-base text-ink-gray-6">Reads the “Credit Card” sheet of an Excel workbook: cards side by side, one block per month. Nothing is saved until you confirm.</p>
    <label class="relative flex cursor-pointer flex-col items-center gap-2 rounded-5 border border-dashed border-outline-gray-3 px-4 py-10 text-center hover:bg-surface-gray-1 focus-within:focus-ring" :class="over && 'bg-surface-gray-2'" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="choose($event.dataTransfer?.files[0])">
      <span class="lucide-file-spreadsheet size-7 text-ink-gray-5" aria-hidden="true" />
      <span class="text-base-medium">{{ file ? file.name : 'Choose an .xlsx file' }}</span><span class="text-sm text-ink-gray-5">{{ busy ? 'Working…' : 'or drop it here' }}</span>
      <input type="file" accept=".xlsx" class="absolute inset-0 cursor-pointer opacity-0" @change="picked" />
    </label>
    <ErrorMessage :message="error" />
    <section v-if="found">
      <h2 class="mb-2 text-lg-semibold">{{ fresh.length ? `${plural(fresh.length, 'new statement')}, ${plural(fresh.reduce((s, x) => s + x.count, 0), 'transaction')}` : 'Nothing new. Everything in this workbook is already in PA.' }}</h2>
      <List :columns="{ base: ['minmax(0,1fr)', '7rem', '7rem'], xl: ['9rem', 'minmax(0,1fr)', '9rem', '9rem', '9rem', '10rem'] }">
        <ListHeader><ListHeaderCell class="max-xl:hidden">Month</ListHeaderCell><ListHeaderCell>Card</ListHeaderCell><ListHeaderCell class="justify-end max-xl:hidden">Transactions</ListHeaderCell><ListHeaderCell class="justify-end">Amount due</ListHeaderCell><ListHeaderCell class="justify-end max-xl:hidden">Total in sheet</ListHeaderCell><ListHeaderCell class="ps-4">Status</ListHeaderCell></ListHeader>
        <ListRows v-slot="{ item: s }" :items="found" :row-key="(s: Found) => s.card + s.period">
          <ListRow class="min-h-11 py-2 text-base tabular-nums" :class="s.exists && 'opacity-60'">
            <ListCell class="max-xl:hidden">{{ month(s.period) }}</ListCell><ListCell><div><p class="text-base-medium">{{ s.card }}</p><p class="text-sm text-ink-gray-5 xl:hidden">{{ month(s.period) }}</p></div></ListCell>
            <ListCell class="justify-end max-xl:hidden"><div class="text-end">{{ s.count }}<p v-if="s.left_out" class="text-sm text-ink-gray-5">{{ s.left_out }} not counted</p></div></ListCell>
            <ListCell class="justify-end">{{ money(s.computed) }}</ListCell><ListCell class="justify-end text-ink-gray-5 max-xl:hidden">{{ s.sheet_total === null ? '–' : money(s.sheet_total) }}</ListCell>
            <ListCell class="ps-4"><span v-if="s.exists" class="text-sm text-ink-gray-6">Already in PA</span><div v-else class="flex flex-wrap items-center gap-x-2 gap-y-1"><StatusBadge :value="s.paid_on ? 'paid' : s.computed > 0 ? 'unpaid' : 'nothing due'" /><span v-if="s.paid_on" class="text-sm text-ink-gray-5">{{ day(s.paid_on) }}</span></div></ListCell>
          </ListRow>
        </ListRows>
      </List>
      <p class="mt-3 text-p-sm text-ink-gray-6">“Amount due” subtracts refunds and fuel waivers, so it can differ from the sheet’s total. A month is marked paid when the next one lists a payment of the same amount. EMI-converted purchases are kept but not counted.</p>
    </section>
  </div>
</template>
