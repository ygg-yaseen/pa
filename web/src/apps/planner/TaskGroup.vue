<script setup lang="ts">
import TaskRow from './TaskRow.vue';
import type { TopTask } from './types.ts';

/** Tasks under one heading. Rows glide away when they are done and close the gap. */
defineProps<{ name?: string; tasks: TopTask[]; late?: boolean; hideDay?: boolean; hideList?: boolean; small?: boolean }>();
</script>
<template>
  <section>
    <header v-if="name" class="flex min-h-7 items-center gap-2 px-2 pb-1"><h2 class="text-base-semibold" :class="late ? 'text-ink-red-7' : 'text-ink-gray-8'">{{ name }}</h2><span class="flex-1 text-sm tabular-nums text-ink-gray-5">{{ tasks.length }}</span><slot name="actions" /></header>
    <TransitionGroup tag="ul" name="pl-row" class="flex flex-col divide-y divide-outline-gray-1"><TaskRow v-for="t in tasks" :key="t.id" :task="t" :hide-day="hideDay" :hide-list="hideList" :small="small" /></TransitionGroup>
    <slot />
  </section>
</template>
