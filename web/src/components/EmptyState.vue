<script setup lang="ts">
defineProps<{ icon: string; title: string; text?: string }>();
</script>
<template>
  <div class="flex flex-col items-center gap-2 px-4 py-14 text-center">
    <span class="grid size-10 place-items-center rounded-full bg-surface-gray-2"><span :class="[icon, 'size-5 text-ink-gray-5']" aria-hidden="true" /></span>
    <h3 class="text-lg-medium text-ink-gray-8">{{ title }}</h3>
    <p v-if="text" class="max-w-md text-p-base text-ink-gray-6">{{ text }}</p>
    <div class="mt-2 flex flex-wrap justify-center gap-2"><slot /></div>
  </div>
</template>
