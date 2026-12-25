<script setup>
import { Button, ErrorMessage, LoadingText } from 'frappe-ui';
defineProps({ error: String });
defineEmits(['retry']);
</script>
<template>
  <div class="grid justify-items-center gap-3 py-16">
    <template v-if="error"><ErrorMessage :message="error" /><Button label="Try again" @click="$emit('retry')" /></template>
    <LoadingText v-else />
  </div>
</template>
