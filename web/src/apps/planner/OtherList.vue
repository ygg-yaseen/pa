<script setup lang="ts">
import { computed } from 'vue';
import { iconOf, isMissed, others, stateOf } from './others.ts';
import type { AppDay } from './types.ts';

/** What PA's other apps have for a day, each under its own heading. */
const props = defineProps<{ days: AppDay[] }>();
const groups = computed(() => others.value.map((o) => ({ ...o, list: props.days.filter((d) => d.app === o.id) })).filter((g) => g.list.length));
</script>
<template>
  <section v-for="g in groups" :key="g.id">
    <header class="flex min-h-7 items-center gap-2 px-2 pb-1"><h2 class="text-base-semibold text-ink-gray-8">{{ g.days }}</h2><span class="text-sm tabular-nums text-ink-gray-5">{{ g.list.length }}</span></header>
    <ul class="flex flex-col divide-y divide-outline-gray-1">
      <li v-for="d in g.list" :key="d.key">
        <RouterLink :to="d.path" class="flex items-start gap-2.5 rounded-4 px-2 py-2 hover:bg-surface-gray-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :style="{ '--hex': d.color }">
          <span class="pl-sign mt-px size-[18px] shrink-0" :class="iconOf(d)" aria-hidden="true" />
          <span class="min-w-0 flex-1"><span class="block truncate text-base" :class="d.done ? 'text-ink-gray-5 line-through' : 'text-ink-gray-8'">{{ d.title }}</span><span class="mt-1 block text-sm" :class="isMissed(d) ? 'text-ink-red-7' : 'text-ink-gray-6'">{{ stateOf(d) }}</span></span>
          <span class="text-base-medium tabular-nums text-ink-gray-8">{{ d.value }}</span>
        </RouterLink>
      </li>
    </ul>
  </section>
</template>
