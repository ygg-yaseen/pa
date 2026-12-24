<script setup lang="ts">
import { computed } from 'vue';
import { settings } from './meta.ts';
import { weekdays } from './repeat.ts';

/** The days of the week as round buttons, any of them pressed. */
defineProps<{ days: Set<number> }>();
const emit = defineEmits<{ toggle: [number] }>();
const week = computed(() => [0, 1, 2, 3, 4, 5, 6].map((i) => (i + settings.value.week_start) % 7));
</script>
<template>
  <div class="flex gap-1.5" role="group" aria-label="Days of the week">
    <button v-for="d in week" :key="d" type="button" :aria-pressed="days.has(d)" :aria-label="weekdays[d]" class="grid size-8 place-items-center rounded-full text-sm-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :class="days.has(d) ? 'bg-surface-gray-10 text-ink-base' : 'bg-surface-gray-3 text-ink-gray-7 hover:bg-surface-gray-4'" @click="emit('toggle', d)">{{ weekdays[d][0] }}</button>
  </div>
</template>
