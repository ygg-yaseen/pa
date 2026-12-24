<script setup lang="ts">
import { Button } from 'frappe-ui';
import { computed, ref } from 'vue';
import { useZone } from './carry.ts';
import ListDialog from './ListDialog.vue';
import { lists } from './meta.ts';
import { moveTo } from './tasks.ts';
import type { List } from './types.ts';

/** The lists, to choose from and to drop a task on. */
const props = defineProps<{ list: number | null }>();
const emit = defineEmits<{ pick: [number | null] }>();
const editing = ref<{ list?: List } | null>(null);
const open = computed(() => lists.value.reduce((n, l) => n + l.open, 0));
const target = ref<number | null>(null);
useZone({
  over(e, t) {
    const id = Number((document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-list]') as HTMLElement | null)?.dataset.list);
    if (!id || id === t.list_id) return false;
    target.value = id;
    return true;
  },
  out() { target.value = null; },
  drop(t) { const l = lists.value.find((x) => x.id === target.value); if (l) void moveTo(t, l.id, l.name); },
});
const row = 'flex min-w-0 flex-1 items-center gap-2 rounded-4 px-1.5 py-1.5 text-start text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3';
</script>
<template>
  <div class="flex flex-col gap-4">
    <button type="button" :class="[row, list === null ? 'bg-surface-gray-3 text-ink-gray-9' : 'text-ink-gray-8 hover:bg-surface-gray-2']" :aria-current="list === null ? 'page' : undefined" @click="emit('pick', null)"><span class="lucide-inbox size-4 text-ink-gray-6" aria-hidden="true" /><span class="flex-1">All tasks</span><span class="text-sm tabular-nums text-ink-gray-5">{{ open || '' }}</span></button>
    <section>
      <div class="flex items-center ps-1.5"><h2 class="flex-1 text-base-semibold">Lists</h2><Button variant="ghost" icon="lucide-plus" label="Add a list" tooltip="Add a list" @click="editing = {}" /></div>
      <ul class="mt-1 flex flex-col gap-0.5">
        <li v-for="l in lists" :key="l.id" :data-list="l.id" class="group flex items-center rounded-4" :class="[props.list === l.id ? 'bg-surface-gray-3' : 'hover:bg-surface-gray-2', target === l.id && 'ring-2 ring-outline-gray-5']">
          <button type="button" :class="[row, props.list === l.id ? 'text-ink-gray-9' : 'text-ink-gray-8']" :aria-current="props.list === l.id ? 'page' : undefined" @click="emit('pick', l.id)"><span class="mx-[3px] size-2.5 shrink-0 rounded-full" :style="{ background: l.color }" aria-hidden="true" /><span class="flex-1 truncate">{{ l.name }}</span><span class="text-sm tabular-nums text-ink-gray-5 group-focus-within:hidden group-hover:hidden">{{ l.open || '' }}</span></button>
          <Button variant="ghost" icon="lucide-pencil" :label="`Change ${l.name}`" class="hidden focus-visible:flex group-focus-within:flex group-hover:flex [@media(hover:none)]:flex" @click="editing = { list: l }" />
        </li>
      </ul>
    </section>
    <ListDialog v-if="editing" v-bind="editing" @close="editing = null" @added="(id) => emit('pick', id)" @deleted="editing?.list?.id === list && emit('pick', null)" />
  </div>
</template>
