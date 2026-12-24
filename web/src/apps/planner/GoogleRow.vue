<script setup lang="ts">
import { google, googleState } from './google.ts';

/** One line about Google: what there is to know or to do, or the way to connect it. Nothing while all is well. */
const row = 'mt-1 flex min-w-0 items-center gap-2 rounded-4 px-1.5 py-1.5 text-start text-sm hover:bg-surface-gray-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3';
</script>
<template>
  <RouterLink v-if="googleState && !googleState.fine" to="/planner/settings" :class="[row, googleState.you ? 'text-ink-amber-7' : 'text-ink-gray-6']"><span :class="[googleState.icon, 'size-4 shrink-0']" aria-hidden="true" /><span role="status">{{ googleState.text }}</span></RouterLink>
  <RouterLink v-else-if="google && !googleState" to="/planner/settings" :class="[row, 'text-ink-gray-6']"><span class="lucide-calendar-sync size-4 shrink-0" aria-hidden="true" />Connect Google Calendar</RouterLink>
</template>
