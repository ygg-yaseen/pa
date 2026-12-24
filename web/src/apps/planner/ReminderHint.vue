<script setup lang="ts">
import { Alert, Button } from 'frappe-ui';
import { computed, ref } from 'vue';
import { asking, forgotten, native, notices } from '../../native.ts';

/** Offers reminders once, and again when macOS has forgotten that they were allowed. */
const KEY = 'pa-planner-no-hint', closed = ref(localStorage.getItem(KEY) === '1');
const words = computed(() => (asking.value ? { title: 'macOS is asking you', text: 'Look at the top right corner of the screen and choose Allow.' }
  : forgotten.value ? { title: 'macOS wants your OK again', text: 'PA was updated, and macOS no longer shows its reminders until you allow them again.' }
  : { title: 'Let PA remind you', text: 'Reminders of events and tasks arrive on this Mac even while PA is closed.' }));
function close() { closed.value = true; localStorage.setItem(KEY, '1'); localStorage.removeItem('pa-notices'); }
</script>
<template>
  <Alert v-if="native && notices === 'ask' && (forgotten || !closed)" theme="blue" :title="words.title" :description="words.text">
    <template #actions><Button variant="solid" label="Turn on" :loading="asking" @click="native.allow()" /><Button v-if="!asking" label="Not now" @click="close" /></template>
  </Alert>
</template>
