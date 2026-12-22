<script setup lang="ts">
import { colorOf } from './types.ts';
defineProps<{ name: string; color: number | null }>();
</script>
<template><span class="inline-flex min-w-0 items-center gap-2"><i class="size-2.5 shrink-0 rounded-1" :style="{ background: colorOf(color) }" /><span class="truncate">{{ name }}</span></span></template>
