<script setup lang="ts" generic="T extends string | number | null">
import { FormLabel } from 'frappe-ui';

defineProps<{ label: string; options: { value: T; hex: string; name: string }[] }>();
const value = defineModel<T>({ required: true });
</script>
<template>
  <div class="flex flex-col gap-1.5">
    <FormLabel :label="label" />
    <div class="flex flex-wrap gap-1.5" role="radiogroup" :aria-label="label">
      <button v-for="o in options" :key="String(o.value)" type="button" role="radio" :aria-checked="value === o.value" :aria-label="o.name" :title="o.name" class="grid size-6 place-items-center rounded-full ring-offset-2 ring-offset-surface-elevation-2 transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-4" :class="value === o.value && 'ring-2 ring-outline-gray-5'" :style="{ background: o.hex }" @click="value = o.value">
        <span v-if="value === o.value" class="lucide-check size-3.5 text-white" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
