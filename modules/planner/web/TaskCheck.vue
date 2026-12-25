<script setup>
import { computed } from 'vue';
import { priorities } from './basics.js';
import { isDone, tick } from './tasks.js';

/** The round box that ticks a task off, in the colour of its priority. `inner`: it stands inside another button, whose card offers the same. */
const props = defineProps({ task: Object, inner: Boolean });
const done = computed(() => isDone(props.task));
</script>
<template>
  <component :is="inner ? 'span' : 'button'" v-bind="inner ? { 'aria-hidden': true } : { type: 'button', role: 'checkbox', 'aria-checked': done, 'aria-label': `${task.title}: done` }" class="pl-tick" :class="[priorities[task.priority].tone, { done, inner }]" @pointerdown.stop @click.stop="tick(task)"><span class="lucide-check" aria-hidden="true" /></component>
</template>
