<script setup lang="ts">
import { Button, dialog, TextInput, toast } from 'frappe-ui';
import { reactive } from 'vue';
import { del, patch, post } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { google, reloadGoogle } from './google.ts';
import { bump, calendars, reloadMeta, usable } from './meta.ts';
import ReminderField from './ReminderField.vue';
import Swatches from './Swatches.vue';
import { base, type Calendar, colorChoices, freeColor } from './types.ts';

const props = defineProps<{ calendar?: Calendar }>();
const emit = defineEmits<{ close: [] }>();
const c = props.calendar;
const form = reactive({ name: c?.name ?? '', color: c?.color ?? freeColor(calendars.value), reminders: c?.reminders ?? [10] as number[] | null });
async function run() {
  const id = c?.id ?? (await post<{ id: number }>(`${base}/calendars`, { name: form.name, color: form.color })).id;
  await patch(`${base}/calendars/${id}`, { name: form.name, color: form.color, reminders: form.reminders ?? [] });
  await reloadMeta();
}
const remove = (close: () => void) => dialog.danger({
  title: `Delete ${c!.name}?`, message: 'All events in this calendar are deleted with it. This cannot be undone.',
  onConfirm: async () => { await del(`${base}/calendars/${c!.id}`); await reloadMeta(); bump(); toast.success('Deleted'); close(); },
});
const hide = (close: () => void) => dialog.confirm({
  title: `Take ${c!.name} out of PA?`, message: 'It stays in Google as it is. You can bring it back in the planner’s settings.', confirmLabel: 'Take out',
  onConfirm: async () => { await patch(`${base}/google/calendars`, { id: c!.google_id, sync: false }); await Promise.all([reloadMeta(), reloadGoogle()]); bump(); close(); },
});
</script>
<template>
  <FormDialog :title="c ? 'Calendar' : 'New calendar'" :submit="c ? 'Save' : 'Add'" size="md" :run="run" @close="emit('close')">
    <p v-if="c?.google_id" class="text-p-base text-ink-gray-6">This calendar comes from Google. What you choose here only changes how PA shows it.</p>
    <p v-else-if="google?.connected && c?.writable !== false" class="text-p-base text-ink-gray-6">Events in this calendar stay in PA. For events that should be in Google too, use one of your Google calendars.</p>
    <TextInput v-model="form.name" label="Name" :autofocus="!c" maxlength="100" required />
    <Swatches v-model="form.color" label="Colour" :options="colorChoices(c?.color)" />
    <ReminderField v-model="form.reminders" label="Remind me before each event" :all-day="false" :standard="[]" fixed />
    <template v-if="c?.google_id" #extra="{ close }"><Button variant="ghost" label="Take out of PA" @click="hide(close)" /></template>
    <template v-else-if="c && c.writable && usable.length > 1" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
  </FormDialog>
</template>
