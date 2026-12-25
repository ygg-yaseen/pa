<script setup>
import { BottomSheet, toast } from 'frappe-ui';
import { watch } from 'vue';

/** What comes up from below on a phone. Toasts would lie over it, so they make way. */
const open = defineModel('open', { type: Boolean, required: true });
watch(open, (o) => { if (o) toast.dismiss(); }, { immediate: true });
</script>
<template><BottomSheet v-model:open="open"><slot /></BottomSheet></template>
