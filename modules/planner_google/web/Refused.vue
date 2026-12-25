<script setup>
import { settle } from './google.js';

/** On the card of an event whose last change Google did not take. `close`: closes that card */
const props = defineProps({ item: Object, close: Function });
function choose(how) { const { event } = props.item; props.close(); void settle(event, how); }
</script>
<template>
  <div v-if="item.refused" class="flex gap-2.5 rounded-4 bg-surface-amber-2 p-2.5 text-p-sm text-ink-gray-8">
    <span class="lucide-triangle-alert mt-0.5 size-4 shrink-0 text-ink-amber-6" aria-hidden="true" />
    <div class="min-w-0"><p>Google did not take your last change. {{ item.refused }}</p><p class="mt-1 flex gap-3"><button type="button" class="underline" @click="choose('retry')">Try again</button><button type="button" class="underline" @click="choose('revert')">Use Google’s version</button></p></div>
  </div>
</template>
