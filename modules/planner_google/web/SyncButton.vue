<script setup>
import { Button, toast } from 'frappe-ui';
import { googleState, stuck, syncNow } from './google.js';

const look = () => { void syncNow().catch((e) => toast.error(e.message)); };
</script>
<template>
  <Button v-if="googleState && !stuck" variant="ghost" label="Sync with Google now" :tooltip="googleState.fine && !googleState.busy ? 'In step with Google. Sync now' : googleState.text" @click="look">
    <template #icon><span class="lucide-refresh-cw size-4" :class="googleState.busy && 'animate-spin motion-reduce:animate-none'" aria-hidden="true" /></template>
  </Button>
</template>
