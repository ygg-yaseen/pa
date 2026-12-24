<script setup lang="ts">
import { Dialog, TextInput } from 'frappe-ui';
import { ref, watch } from 'vue';
import { get } from '../../api.ts';
import { dayText, spanOf, todayDay, whenText } from './dates.ts';
import { hexOf } from './meta.ts';
import { base, type Item } from './types.ts';
import { itemKey } from './ui.ts';

const emit = defineEmits<{ close: []; pick: [Item] }>();
const open = ref(true), words = ref(''), found = ref<Item[] | null>(null), error = ref('');
let turn = 0, picked: Item | null = null;
watch(words, async (w) => {
  const mine = ++turn;
  if (!w.trim()) { found.value = null; return; }
  await new Promise((r) => setTimeout(r, 120)); // wait for the next letter
  if (mine !== turn) return;
  try { const list = await get<Item[]>(`${base}/search?q=${encodeURIComponent(w.trim())}`); if (mine === turn) { found.value = list; error.value = ''; } } catch (e) { error.value = (e as Error).message; }
});
const pick = (i: Item) => { picked = i; open.value = false; };
const old = (i: Item) => spanOf(i).last < todayDay();
</script>
<template>
  <Dialog v-model:open="open" title="Search" size="xl" position="top" @after-leave="picked ? emit('pick', picked) : emit('close')">
    <TextInput v-model="words" size="md" autofocus placeholder="Title, place or notes" aria-label="Search events" @keydown.enter.prevent="found?.[0] && pick(found[0])"><template #prefix><span class="lucide-search size-4 text-ink-gray-5" aria-hidden="true" /></template></TextInput>
    <div class="mt-3 flex max-h-[60vh] min-h-24 flex-col gap-1 overflow-y-auto" aria-live="polite">
      <p v-if="error" class="p-2 text-base text-ink-red-6">{{ error }}</p>
      <p v-else-if="!found" class="p-2 text-base text-ink-gray-5">Type to find an event. The next ones come first.</p>
      <p v-else-if="!found.length" class="p-2 text-base text-ink-gray-5">Nothing found.</p>
      <button v-for="i in found ?? []" :key="itemKey(i)" type="button" class="pl-event shrink-0 p-1.5" :class="old(i) && 'over'" :style="{ '--hex': hexOf(i) }" @click="pick(i)">
        <span class="min-w-0 flex-1"><span class="block truncate text-base-medium">{{ i.title || '(No title)' }}</span><span class="block truncate text-sm text-ink-gray-6">{{ i.repeats ? `${old(i) ? 'Last' : 'Next'}: ` : '' }}{{ whenText(i) }}<template v-if="i.location"> · {{ i.location }}</template></span></span>
      </button>
    </div>
  </Dialog>
</template>
