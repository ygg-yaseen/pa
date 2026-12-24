<script setup lang="ts">
import { Button } from 'frappe-ui';
import { computed, ref, watch } from 'vue';
import { addMonth, monthBegin, say, todayDay, weekBegin, ymd } from './dates.ts';

/** A small month to jump around with. `from` and `to` mark the days on show. */
const props = defineProps<{ day: number; from: number; to: number }>();
const emit = defineEmits<{ pick: [number] }>();
const month = ref(monthBegin(props.day));
watch(() => props.day, (d) => { month.value = monthBegin(d); });
const days = computed(() => { const first = weekBegin(month.value); return Array.from({ length: 42 }, (_, i) => first + i); });
const marked = (d: number) => props.to - props.from < 8 && d >= props.from && d <= props.to;
</script>
<template>
  <section aria-label="Month">
    <div class="flex items-center gap-0.5 ps-1.5">
      <h2 class="flex-1 text-base-semibold">{{ say(month, { month: 'long', year: 'numeric' }) }}</h2>
      <Button variant="ghost" icon="lucide-chevron-left" label="Month before" @click="month = addMonth(month, -1)" /><Button variant="ghost" icon="lucide-chevron-right" label="Month after" @click="month = addMonth(month, 1)" />
    </div>
    <div class="mt-1 grid grid-cols-7 text-center text-xs text-ink-gray-5" aria-hidden="true"><span v-for="d in days.slice(0, 7)" :key="d" class="py-1">{{ say(d, { weekday: 'narrow' }) }}</span></div>
    <div class="grid grid-cols-7 gap-y-0.5">
      <button v-for="d in days" :key="d" type="button" class="grid h-7 place-items-center text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :class="[marked(d) && 'bg-surface-gray-2', d === from && 'rounded-s-4', d === to && 'rounded-e-4']" :aria-label="say(d, { weekday: 'long', day: 'numeric', month: 'long' })" :aria-current="d === todayDay() ? 'date' : undefined" @click="emit('pick', d)">
        <span class="pl-disc" :class="d === todayDay() ? 'today' : [ymd(d).m === ymd(month).m ? 'text-ink-gray-8' : 'text-ink-gray-4', 'hover:bg-surface-gray-3']">{{ ymd(d).d }}</span>
      </button>
    </div>
  </section>
</template>
