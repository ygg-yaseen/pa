<script setup lang="ts">
import { Button, Dialog, Radio, RadioGroup } from 'frappe-ui';
import { ref } from 'vue';
import type { Scope } from './types.ts';

/** Which events of a series does this mean? */
const props = defineProps<{ verb: 'Change' | 'Delete'; choices: Scope[] }>();
const emit = defineEmits<{ answer: [Scope | null] }>();
const labels: Record<Scope, string> = { one: 'This event', following: 'This and the following events', all: 'All events' };
const chosen = ref<Scope>(props.choices[0]);
const open = ref(true);
let said: Scope | null = null;
const ok = () => { said = chosen.value; open.value = false; };
</script>
<template>
  <Dialog v-model:open="open" :title="`${verb} repeating event`" size="sm" @after-leave="emit('answer', said)">
    <form class="flex flex-col gap-5" @submit.prevent="ok">
      <RadioGroup v-model="chosen" padded aria-label="Which events"><Radio v-for="c in choices" :key="c" :value="c" :label="labels[c]" /></RadioGroup>
      <div class="flex justify-end gap-2"><Button label="Cancel" @click="open = false" /><Button variant="solid" :theme="verb === 'Delete' ? 'red' : 'gray'" type="submit" autofocus :label="verb" /></div>
    </form>
  </Dialog>
</template>
