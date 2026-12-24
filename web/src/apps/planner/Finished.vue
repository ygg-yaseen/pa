<script setup lang="ts">
import { Button } from 'frappe-ui';
import { computed, ref } from 'vue';
import TaskGroup from './TaskGroup.vue';
import { useFinished } from './tasks.ts';

/** Tasks that are done, latest first, kept out of the way until somebody asks. */
const props = defineProps<{ list: number | null }>();
const STEP = 30, limit = ref(STEP);
const { data, tasks } = useFinished(() => `limit=${limit.value}${props.list ? `&list=${props.list}` : ''}`);
const more = computed(() => tasks.value.length >= limit.value);
</script>
<template>
  <TaskGroup v-if="tasks.length" name="Finished" :tasks="tasks" :hide-list="list !== null"><Button v-if="more" variant="ghost" class="mt-2" label="Show more" @click="limit += STEP" /></TaskGroup>
  <p v-else-if="data" class="px-2 text-base text-ink-gray-5">Nothing finished yet.</p>
</template>
