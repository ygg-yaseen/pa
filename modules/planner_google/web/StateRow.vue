<script setup>
import { googleState } from './google.js';

/** One line about Google when there is something to know or to do. Nothing while all is well. */
</script>
<template>
  <RouterLink v-if="googleState && !googleState.fine" to="/planner/settings" class="mt-1 flex min-w-0 items-center gap-2 rounded-4 px-1.5 py-1.5 text-start text-sm hover:bg-surface-gray-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :class="googleState.you ? 'text-ink-amber-7' : 'text-ink-gray-6'">
    <span :class="[googleState.icon, 'size-4 shrink-0']" aria-hidden="true" /><span role="status">{{ googleState.text }}</span>
  </RouterLink>
</template>
