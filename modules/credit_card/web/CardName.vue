<script setup>
import { colorOf } from './basics.js';
defineProps({ name: String, color: Number });
</script>
<template><span class="inline-flex min-w-0 items-center gap-2"><i class="size-2.5 shrink-0 rounded-1" :style="{ background: colorOf(color) }" /><span class="truncate">{{ name }}</span></span></template>
