<script setup>
import { List, ListCell, ListHeader, ListHeaderCell, ListHeaderCellSort, ListRow, ListRows } from 'frappe-ui/list';
import { computed } from 'vue';
import { day, dayShort, money } from '#base/format.js';
import CardName from './CardName.vue';

const props = defineProps({ rows: Array, showCard: Boolean, selectable: Boolean, sortable: Boolean });
const emit = defineEmits(['open']);
const selection = defineModel('selection', { type: Array, default: () => [] });
const order = defineModel('order', { type: Object });

const cols = computed(() => [
  { key: 'date', label: 'Date', class: 'max-lg:hidden' }, { key: 'merchant', label: 'Merchant', class: '' }, { key: 'category', label: 'Category', class: 'max-lg:hidden' },
  ...(props.showCard ? [{ key: 'card', label: 'Card', class: 'max-lg:hidden' }] : []), { key: 'amount', label: 'Amount', class: 'justify-end' },
]);
const columns = computed(() => ({ base: ['minmax(0,1fr)', '8rem'], lg: ['6.5rem', 'minmax(0,1fr)', '9rem', ...(props.showCard ? ['7rem'] : []), '9rem'] }));
const direction = (k) => (order.value?.sort === k ? order.value.dir : null);
function sortBy(k) {
  const now = direction(k);
  order.value = { sort: k, dir: now ? (now === 'asc' ? 'desc' : 'asc') : k === 'date' || k === 'amount' ? 'desc' : 'asc' };
}
const detail = (t) => [t.location, t.note, !t.counted && 'Not counted in total'].filter(Boolean).join(' · ');
</script>
<template>
  <List v-model:selection="selection" :columns="columns" :selectable="selectable" class="list-row-px-3">
    <ListHeader>
      <template v-for="c in cols" :key="c.key">
        <ListHeaderCellSort v-if="sortable" :class="c.class" :align="c.key === 'amount' ? 'end' : 'start'" :direction="direction(c.key)" @click="sortBy(c.key)">{{ c.label }}</ListHeaderCellSort>
        <ListHeaderCell v-else :class="c.class">{{ c.label }}</ListHeaderCell>
      </template>
    </ListHeader>
    <ListRows v-slot="{ item: t, value }" :items="rows" row-key="id">
      <ListRow :value="String(value)" class="min-h-11 py-2" :aria-label="`${t.merchant}, ${money(t.amount)}`" @click="emit('open', t)">
        <ListCell class="text-base text-ink-gray-6 max-lg:hidden">{{ day(t.date) }}</ListCell>
        <ListCell>
          <div class="min-w-0">
            <p :class="['truncate text-base-medium', t.counted ? 'text-ink-gray-8' : 'text-ink-gray-5']">{{ t.merchant }}</p>
            <p v-if="detail(t)" class="mt-0.5 truncate text-sm text-ink-gray-5">{{ detail(t) }}</p>
            <p class="mt-0.5 truncate text-sm text-ink-gray-5 lg:hidden">{{ [dayShort(t.date), t.category, showCard && t.card].filter(Boolean).join(' · ') }}</p>
          </div>
        </ListCell>
        <ListCell class="max-lg:hidden"><span class="truncate text-base text-ink-gray-7">{{ t.category }}</span></ListCell>
        <ListCell v-if="showCard" class="text-base text-ink-gray-7 max-lg:hidden"><CardName :name="t.card" :color="t.color" /></ListCell>
        <ListCell class="justify-end">
          <div class="text-end tabular-nums">
            <p :class="['text-base-medium', !t.counted ? 'text-ink-gray-5 line-through' : t.kind === 'debit' ? 'text-ink-gray-8' : 'text-ink-green-7']">{{ t.kind === 'debit' ? '' : '− ' }}{{ money(t.amount) }}</p>
            <p v-if="t.kind !== 'debit'" class="mt-0.5 text-sm text-ink-gray-5">{{ t.kind === 'payment' ? 'Payment' : 'Credit' }}</p>
          </div>
        </ListCell>
      </ListRow>
    </ListRows>
  </List>
</template>
