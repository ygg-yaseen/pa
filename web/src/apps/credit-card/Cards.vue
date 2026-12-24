<script setup lang="ts">
import { Badge, Button, Checkbox, Combobox, dialog, Progress, Select, Textarea, TextInput, toast } from 'frappe-ui';
import { reactive, ref } from 'vue';
import { del, patch, post, useGet } from '../../api.ts';
import AppHeader from '../../components/AppHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormDialog from '../../components/FormDialog.vue';
import PageState from '../../components/PageState.vue';
import { money0, plural } from '../../format.ts';
import { num, reloadMeta } from './meta.ts';
import { base, type Card, colorOf } from './types.ts';

const COLORS = ['Blue', 'Orange', 'Aqua', 'Yellow', 'Magenta', 'Green', 'Violet', 'Red'];
const { data, error, reload } = useGet<Card[]>(() => `${base}/cards`);
const open = ref<Card | 'new'>();
const form = reactive({ name: '', bank: '', network: '' as string | null, last4: '', credit_limit: '', billing_day: '', due_day: '', color: '', notes: '', archived: false });
function edit(c: Card | 'new') {
  const x = c === 'new' ? null : c;
  const str = (n: number | null | undefined) => (n == null ? '' : String(n));
  Object.assign(form, { name: x?.name ?? '', bank: x?.bank ?? '', network: x?.network ?? '', last4: x?.last4 ?? '', credit_limit: str(x?.credit_limit), billing_day: str(x?.billing_day), due_day: str(x?.due_day), color: str(x?.color), notes: x?.notes ?? '', archived: x?.archived ?? false });
  open.value = c;
}
const done = async () => { await reload(); await reloadMeta(); };
async function save() {
  const body = { ...form, credit_limit: num(form.credit_limit), billing_day: num(form.billing_day), due_day: num(form.due_day), color: num(form.color) };
  await (open.value === 'new' ? post(`${base}/cards`, body) : patch(`${base}/cards/${open.value!.id}`, body));
  toast.success(open.value === 'new' ? 'Card added' : 'Saved');
  await done();
}
function remove(close: () => void) {
  const c = open.value as Card;
  dialog.danger({ title: `Delete ${c.name}?`, message: c.statements ? `Its ${plural(c.statements, 'statement')} and all their transactions are erased. This cannot be undone.${c.archived ? '' : ' To keep the history, mark the card as closed instead.'}` : 'It has no statements yet. This cannot be undone.', confirmLabel: 'Delete card',
    onConfirm: async () => { await del(`${base}/cards/${c.id}`); toast.success('Card deleted'); close(); await done(); } });
}
const used = (c: Card) => Math.round((Math.max(c.outstanding, 0) / c.credit_limit!) * 100);
</script>
<template>
  <AppHeader title="Cards"><Button variant="solid" icon-left="lucide-plus" label="Add" @click="edit('new')" /></AppHeader>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <div v-else class="page">
    <p class="text-p-sm text-ink-gray-6">Only the last 4 digits are kept. Never enter a full card number, CVV or PIN.</p>
    <EmptyState v-if="!data.length" icon="lucide-credit-card" title="No cards yet" text="Add your first card, or import your workbook."><Button label="Import workbook" route="/credit-card/import" /></EmptyState>
    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <article v-for="c in data" :key="c.id" class="panel flex flex-col gap-4 p-4" :class="c.archived && 'opacity-60'">
        <header class="flex items-start gap-3">
          <span class="grid size-9 shrink-0 place-items-center rounded-4" :style="{ background: `color-mix(in srgb, ${colorOf(c.color)} 16%, transparent)`, color: colorOf(c.color) }"><span class="lucide-credit-card size-5" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1"><h2 class="flex items-center gap-2 truncate text-lg-semibold">{{ c.name }}<Badge v-if="c.archived" label="Closed" /></h2><p class="mt-0.5 truncate text-sm text-ink-gray-5">{{ [c.bank, c.network, c.last4 && `•••• ${c.last4}`].filter(Boolean).join(' · ') || 'No details yet' }}</p></div>
          <Button variant="ghost" icon="lucide-pencil" :label="`Edit ${c.name}`" @click="edit(c)" />
        </header>
        <div><p class="text-sm text-ink-gray-5">To pay</p><p class="mt-1 text-3xl-semibold">{{ money0(c.outstanding) }}</p>
          <Progress v-if="c.credit_limit" class="mt-2" :value="Math.min(used(c), 100)" :label="`${used(c)}% of ${money0(c.credit_limit)} limit`" /></div>
        <dl class="grid grid-cols-3 gap-2 text-base"><div v-for="[k, x] in [['Limit', c.credit_limit ? money0(c.credit_limit) : '–'], ['Billing day', c.billing_day ?? '–'], ['Due day', c.due_day ?? '–']]" :key="k!"><dt class="text-sm text-ink-gray-5">{{ k }}</dt><dd class="mt-0.5">{{ x }}</dd></div></dl>
        <RouterLink class="mt-auto border-t border-outline-gray-1 pt-3 text-sm text-ink-gray-6 hover:text-ink-gray-9" :to="`/credit-card/transactions?card=${c.id}`">{{ plural(c.statements, 'statement') }}, {{ money0(c.spent) }} billed</RouterLink>
      </article>
    </div>
  </div>
  <FormDialog v-if="open" :title="open === 'new' ? 'Add card' : `Edit ${open.name}`" :submit="open === 'new' ? 'Add card' : 'Save'" size="xl" :run="save" @close="open = undefined">
    <div class="grid gap-4 sm:grid-cols-2">
      <TextInput v-model="form.name" :autofocus="open === 'new'" label="Card name" maxlength="60" required />
      <TextInput v-model="form.bank" label="Bank" maxlength="60" />
      <Combobox v-model="form.network" label="Network" open-on-click placeholder="Choose" :options="['Visa', 'Mastercard', 'RuPay', 'American Express', 'Diners Club', 'Other']" />
      <TextInput v-model="form.last4" label="Last 4 digits" inputmode="numeric" pattern="\d{4}" maxlength="4" autocomplete="off" />
      <TextInput v-model="form.credit_limit" label="Credit limit (₹)" type="number" min="0" />
      <Select v-model="form.color" label="Colour in charts" :options="[{ label: open === 'new' ? 'Pick for me' : 'Grey', value: '' }, ...COLORS.map((label, i) => ({ label, value: String(i + 1) }))]"><template #item-prefix="{ item }"><i class="size-3 rounded-1" :style="{ background: colorOf(Number(item.value) || null) }" /></template></Select>
      <TextInput v-model="form.billing_day" label="Billing day" description="Day of month the bill is made" type="number" min="1" max="31" />
      <TextInput v-model="form.due_day" label="Due day" description="Day of month the bill has to be paid" type="number" min="1" max="31" />
    </div>
    <Textarea v-model="form.notes" label="Notes" :rows="2" maxlength="1000" />
    <Checkbox v-if="open !== 'new'" v-model="form.archived" label="Card is closed" description="Keeps its history, but no new statements" />
    <template v-if="open !== 'new'" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
  </FormDialog>
</template>
