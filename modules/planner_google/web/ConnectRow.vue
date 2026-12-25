<script setup>
import { google } from './google.js';
</script>
<template>
  <RouterLink v-if="google && !google.connected" to="/planner/settings" class="mt-1 flex min-w-0 items-center gap-2 rounded-4 px-1.5 py-1.5 text-start text-sm text-ink-gray-6 hover:bg-surface-gray-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3">
    <span class="lucide-calendar-sync size-4 shrink-0" aria-hidden="true" />Connect Google Calendar
  </RouterLink>
</template>
