<script setup lang="ts">
import { computed } from 'vue';
import { isDone, tick } from './tasks.ts';
import { priorities, type Task } from './types.ts';

/** The round box that ticks a task off, in the colour of its priority. `inner`: it stands inside another button, whose card offers the same. */
const props = defineProps<{ task: Task; inner?: boolean }>();
const done = computed(() => isDone(props.task));
</script>
<template>
  <component :is="inner ? 'span' : 'button'" v-bind="inner ? { 'aria-hidden': true } : { type: 'button', role: 'checkbox', 'aria-checked': done, 'aria-label': `${task.title}: done` }" class="pl-tick" :class="[priorities[task.priority].tone, { done, inner }]" @pointerdown.stop @click.stop="tick(task)"><span class="lucide-check" aria-hidden="true" /></component>
</template>
