<script setup lang="ts">
import { Button } from 'frappe-ui';
import { computed } from 'vue';
import { iconOf, isMissed, others, stateOf } from './others.ts';
import type { AppDay } from './types.ts';
import { detail } from './ui.ts';

/** What stands beside something from another app, such as a card payment. */
const props = defineProps<{ day: AppDay }>();
const app = computed(() => others.value.find((o) => o.id === props.day.app)?.name);
</script>
<template>
  <article class="flex w-full flex-col gap-3 p-4 sm:w-80" :aria-label="day.title" :style="{ '--hex': day.color }">
    <header class="flex items-start gap-3">
      <span class="pl-sign mt-0.5 size-5 shrink-0" :class="iconOf(day)" aria-hidden="true" />
      <div class="min-w-0 flex-1"><h2 class="break-words text-lg-semibold text-ink-gray-9">{{ day.title }}</h2><p class="text-p-base" :class="isMissed(day) ? 'text-ink-red-7' : 'text-ink-gray-7'">{{ stateOf(day) }}</p></div>
      <Button variant="ghost" icon="lucide-x" label="Close" class="-mr-1.5 -mt-1" @click="detail = null" />
    </header>
    <div class="ps-8"><p class="text-3xl-semibold tabular-nums text-ink-gray-9">{{ day.value }}</p><p class="mt-1 text-p-sm text-ink-gray-6">{{ day.text }}</p></div>
    <footer class="ps-8"><Button :label="`Open in ${app}`" icon-right="lucide-arrow-right" :route="day.path" /></footer>
  </article>
</template>
