<script setup lang="ts">
import { Button } from 'frappe-ui';
import { computed } from 'vue';
import { todayDay, weekBegin } from './dates.ts';
import { type Habit, isDue, streakText, useHabits } from './habits.ts';

/** The habits of one day, to tick off in passing. */
const props = defineProps<{ day: number }>();
const { data, toggle } = useHabits(() => ({ from: weekBegin(props.day), to: weekBegin(props.day) + 6 }));
const due = computed(() => (props.day > todayDay() ? [] : (data.value ?? []).filter((h) => isDue(h, props.day))));
const done = (h: Habit) => h.done.includes(props.day);
</script>
<template>
  <section v-if="due.length">
    <header class="flex min-h-7 items-center gap-2 px-2 pb-1"><h2 class="text-base-semibold text-ink-gray-8">Habits</h2><span class="flex-1 text-sm tabular-nums text-ink-gray-5">{{ due.filter(done).length }} of {{ due.length }}</span><Button variant="ghost" label="All habits" route="/planner/habits" /></header>
    <div class="flex flex-wrap gap-2 px-2 pt-1">
      <button v-for="h in due" :key="h.id" type="button" role="checkbox" :aria-checked="done(h)" class="pl-chip" :class="{ done: done(h) }" :style="{ '--hex': h.color }" @click="toggle(h, day)">
        <span class="pl-habit" :class="{ done: done(h) }" aria-hidden="true"><span class="lucide-check" /></span><span class="truncate">{{ h.name }}</span>
        <span v-if="h.times" class="text-sm tabular-nums text-ink-gray-5">{{ h.done.length }}/{{ h.times }}</span>
        <span v-else-if="h.streak > 1" class="flex items-center gap-0.5 text-sm tabular-nums text-ink-gray-5"><span class="lucide-flame size-3.5" aria-hidden="true" />{{ h.streak }}<span class="sr-only">: {{ streakText(h) }} in a row</span></span>
      </button>
    </div>
  </section>
</template>
