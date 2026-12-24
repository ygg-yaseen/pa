<script setup lang="ts">
import { Button } from 'frappe-ui';
import { computed } from 'vue';
import { todayDay } from './dates.ts';
import TaskAdd from './TaskAdd.vue';
import TaskGroup from './TaskGroup.vue';
import { byDay, useTasks } from './tasks.ts';

/** Beside the calendar: tasks that still need a place on it. */
const emit = defineEmits<{ close: [] }>();
const { data, tasks } = useTasks(() => 'open=1');
const groups = computed(() => byDay(tasks.value, todayDay()).filter((g) => g.key === 'late' || g.key === 'none'));
</script>
<template>
  <aside class="flex w-72 shrink-0 flex-col gap-3 border-s border-outline-gray-1 ps-4" aria-label="Tasks to plan">
    <header class="flex items-center"><h2 class="flex-1 text-lg-semibold">Tasks to plan</h2><Button variant="ghost" icon="lucide-x" label="Close" @click="emit('close')" /></header>
    <TaskAdd />
    <div class="-me-2 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pe-2">
      <TaskGroup v-for="g in groups" :key="g.key" :name="g.name" :tasks="g.tasks" :late="g.key === 'late'" small />
      <p v-if="data && !groups.length" class="px-2 text-p-base text-ink-gray-5">Every task has a day. New ones without a day wait here.</p>
      <p v-else-if="data" class="px-2 text-p-sm text-ink-gray-5">Drag a task onto the calendar to give it a day or a time.</p>
    </div>
  </aside>
</template>
