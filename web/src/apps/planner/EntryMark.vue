<script setup lang="ts">
import type { Entry } from './entries.ts';
import { iconOf } from './others.ts';
import TaskCheck from './TaskCheck.vue';

/** What stands in front of something to do: the box that ticks a task off, or the sign of the app it comes from. */
defineOptions({ inheritAttrs: false });
defineProps<{ entry: Entry }>();
</script>
<template>
  <TaskCheck v-if="entry.task" :task="entry.task" inner v-bind="$attrs" />
  <span v-else-if="entry.other" class="pl-sign size-3.5 shrink-0 self-center" :class="iconOf(entry.other)" aria-hidden="true" v-bind="$attrs" />
</template>
