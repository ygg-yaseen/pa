<script setup lang="ts">
import { Dialog, ErrorMessage, Spinner, Switch, toast } from 'frappe-ui';
import { ref } from 'vue';
import { patch, useGet } from '../../api.ts';
import { reloadGoogle } from './google.ts';
import { reloadMeta } from './meta.ts';
import { base, type GoogleCalendar } from './types.ts';

/** Every calendar of the account, asked from Google now, with a switch for each. */
const emit = defineEmits<{ close: [] }>();
const open = ref(true), busy = ref('');
const { data, error, reload } = useGet<GoogleCalendar[]>(() => `${base}/google/calendars`);
async function turn(c: GoogleCalendar, sync: boolean) {
  busy.value = c.id;
  try { await patch(`${base}/google/calendars`, { id: c.id, sync }); c.sync = sync; } catch (e) { toast.error((e as Error).message); await reload(); } finally { busy.value = ''; }
  await Promise.all([reloadMeta(), reloadGoogle()]);
}
</script>
<template>
  <Dialog v-model:open="open" title="Calendars from Google" size="md" @after-leave="emit('close')">
    <p class="text-p-base text-ink-gray-6">Those that are on show up in PA. Turning one off changes nothing in Google.</p>
    <ErrorMessage v-if="error" class="mt-4" :message="error" />
    <div v-else-if="!data" class="grid h-32 place-items-center"><Spinner class="size-5 text-ink-gray-5" /></div>
    <ul v-else class="mt-2 divide-y divide-outline-gray-1">
      <li v-for="c in data" :key="c.id" class="flex items-center gap-3 py-2.5">
        <span class="size-3 shrink-0 rounded-full" :style="{ background: c.color }" aria-hidden="true" />
        <div class="min-w-0 flex-1"><p class="truncate text-base-medium">{{ c.name }}</p><p v-if="c.primary || !c.writable" class="mt-0.5 text-p-sm text-ink-gray-6">{{ c.primary ? 'Your main calendar' : 'Can only be read' }}</p></div>
        <Spinner v-if="busy === c.id" class="size-4 text-ink-gray-5" />
        <Switch :model-value="c.sync" :disabled="Boolean(busy)" :aria-label="`Show ${c.name} in PA`" @update:model-value="(on: boolean) => turn(c, on)" />
      </li>
    </ul>
  </Dialog>
</template>
