<script setup lang="ts">
import { Button, Popover } from 'frappe-ui';
import { computed, ref } from 'vue';
import { dayText, say, todayDay, weekday } from './dates.ts';
import MiniMonth from './MiniMonth.vue';

/** Puts a task on another day: the usual ones, or any day of the small month. */
const props = defineProps<{ day: number | null; repeats?: boolean; label?: string }>();
const emit = defineEmits<{ pick: [number | null] }>();
const open = ref(false);
const choices = computed(() => {
  const today = todayDay(), w = weekday(today), saturday = today + 6 - w, monday = today + ((8 - w) % 7 || 7);
  return [
    { name: 'Today', icon: 'lucide-sun', day: today }, { name: 'Tomorrow', icon: 'lucide-sunrise', day: today + 1 },
    ...(w > 0 && w < 5 ? [{ name: 'This weekend', icon: 'lucide-sofa', day: saturday }] : []), { name: 'Next week', icon: 'lucide-chevrons-right', day: monday },
  ].filter((c) => c.day !== props.day);
});
function pick(day: number | null) { open.value = false; if (day !== props.day) emit('pick', day); }
const row = 'flex w-full items-center gap-2.5 rounded-4 px-2 py-1.5 text-start text-base text-ink-gray-8 hover:bg-surface-gray-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3';
</script>
<template>
  <Popover v-model:open="open" align="end">
    <template #trigger><slot><Button variant="ghost" icon="lucide-calendar-clock" :label="label ?? 'Move to another day'" :tooltip="label ?? 'Move to another day'" /></slot></template>
    <div class="w-64 p-2">
      <button v-for="c in choices" :key="c.name" type="button" :class="row" @click="pick(c.day)"><span :class="[c.icon, 'size-4 text-ink-gray-5']" aria-hidden="true" /><span class="flex-1">{{ c.name }}</span><span class="text-sm text-ink-gray-5">{{ c.day - todayDay() < 7 ? say(c.day, { weekday: 'short' }) : dayText(c.day) }}</span></button>
      <button v-if="day !== null" type="button" :class="row" @click="pick(null)"><span class="lucide-calendar-x size-4 text-ink-gray-5" aria-hidden="true" />{{ repeats ? 'No day, and stop repeating' : 'No day' }}</button>
      <div class="mx-1 my-2 h-px bg-surface-gray-3" />
      <MiniMonth :day="day ?? todayDay()" :from="day ?? -1" :to="day ?? -1" @pick="pick" />
    </div>
  </Popover>
</template>
