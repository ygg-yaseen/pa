<script setup>
import { Button, Dialog, Radio, RadioGroup } from 'frappe-ui';
import { ref } from 'vue';

/** Which events of a series does this mean? */
const props = defineProps({ verb: String, choices: Array });
const emit = defineEmits(['answer']);
const labels = { one: 'This event', following: 'This and the following events', all: 'All events' };
const chosen = ref(props.choices[0]);
const open = ref(true);
let said = null;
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
