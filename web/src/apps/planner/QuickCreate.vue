<script setup lang="ts">
import { Button, ErrorMessage, TabButtons, TextInput } from 'frappe-ui';
import { computed, ref } from 'vue';
import CalendarSelect from './CalendarSelect.vue';
import { whenText } from './dates.ts';
import ListSelect from './ListSelect.vue';
import { lists, settings, usable } from './meta.ts';
import { addTask, planOf } from './tasks.ts';
import { addEvent, draft, editing, taskForm } from './ui.ts';

/** The small form beside a new event on the calendar: a title and Enter is enough. The same place can become a task. */
const kind = ref<'event' | 'task'>('event'), list = ref(lists.value[0].id);
const calendar = ref(draft.value?.calendar_id ?? settings.value.default_calendar);
const title = computed({ get: () => draft.value?.title ?? '', set: (t) => { if (draft.value) draft.value = { ...draft.value, title: t }; } });
const error = ref(''), busy = ref(false);
const body = () => ({ ...draft.value!, title: title.value.trim(), calendar_id: calendar.value ?? undefined });
const task = () => ({ title: title.value.trim(), list_id: list.value, ...planOf(draft.value!.when) });
async function save() {
  if (busy.value || !draft.value) return;
  if (kind.value === 'task' && !title.value.trim()) { error.value = 'What needs doing?'; return; }
  busy.value = true;
  try { await (kind.value === 'task' ? addTask(task()) : addEvent(body())); draft.value = null; } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
function more() {
  const event = body(), start = task();
  draft.value = null;
  if (kind.value === 'task') taskForm.value = { start }; else editing.value = { start: event };
}
</script>
<template>
  <form v-if="draft" class="flex w-80 flex-col gap-3 p-4" aria-label="New event or task" @submit.prevent="save">
    <TabButtons v-model="kind" fluid :options="[{ label: 'Event', value: 'event' }, { label: 'Task', value: 'task' }]" />
    <TextInput v-model="title" autofocus placeholder="Add a title" aria-label="Title" maxlength="500" />
    <button type="button" class="-mx-1.5 flex items-center gap-2 rounded-4 px-1.5 py-1 text-start text-base text-ink-gray-7 hover:bg-surface-gray-2" @click="more"><span class="lucide-clock size-4 shrink-0 text-ink-gray-5" aria-hidden="true" />{{ whenText(draft.when) }}</button>
    <template v-if="kind === 'task'"><ListSelect v-if="lists.length > 1" v-model="list" /></template>
    <CalendarSelect v-else-if="usable.length > 1" v-model="calendar" />
    <ErrorMessage :message="error" />
    <div class="flex justify-end gap-2"><Button variant="ghost" label="More options" @click="more" /><Button variant="solid" type="submit" label="Add" :loading="busy" /></div>
  </form>
</template>
