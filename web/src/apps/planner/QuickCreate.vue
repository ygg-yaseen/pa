<script setup lang="ts">
import { Button, ErrorMessage, TextInput } from 'frappe-ui';
import { computed, ref } from 'vue';
import CalendarSelect from './CalendarSelect.vue';
import { whenText } from './dates.ts';
import { settings, usable } from './meta.ts';
import { addEvent, draft, editing } from './ui.ts';

/** The small form beside a new event on the calendar: a title and Enter is enough. */
const calendar = ref(draft.value?.calendar_id ?? settings.value.default_calendar);
const title = computed({ get: () => draft.value?.title ?? '', set: (t) => { if (draft.value) draft.value = { ...draft.value, title: t }; } });
const error = ref(''), busy = ref(false);
const body = () => ({ ...draft.value!, title: title.value.trim(), calendar_id: calendar.value ?? undefined });
async function save() {
  if (busy.value || !draft.value) return;
  busy.value = true;
  try { await addEvent(body()); draft.value = null; } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
function more() { const start = body(); draft.value = null; editing.value = { start }; }
</script>
<template>
  <form v-if="draft" class="flex w-80 flex-col gap-3 p-4" aria-label="New event" @submit.prevent="save">
    <TextInput v-model="title" autofocus placeholder="Add a title" aria-label="Title" maxlength="500" />
    <button type="button" class="-mx-1.5 flex items-center gap-2 rounded-4 px-1.5 py-1 text-start text-base text-ink-gray-7 hover:bg-surface-gray-2" @click="more"><span class="lucide-clock size-4 shrink-0 text-ink-gray-5" aria-hidden="true" />{{ whenText(draft.when) }}</button>
    <CalendarSelect v-if="usable.length > 1" v-model="calendar" />
    <ErrorMessage :message="error" />
    <div class="flex justify-end gap-2"><Button variant="ghost" label="More options" @click="more" /><Button variant="solid" type="submit" label="Add" :loading="busy" /></div>
  </form>
</template>
