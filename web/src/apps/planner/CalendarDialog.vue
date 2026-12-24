<script setup lang="ts">
import { Button, dialog, TextInput, toast } from 'frappe-ui';
import { reactive } from 'vue';
import { del, patch, post } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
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
</script>
<template>
  <FormDialog :title="c ? 'Calendar' : 'New calendar'" :submit="c ? 'Save' : 'Add'" size="md" :run="run" @close="emit('close')">
    <TextInput v-model="form.name" label="Name" :autofocus="!c" maxlength="100" required />
    <Swatches v-model="form.color" label="Colour" :options="colorChoices(c?.color)" />
    <ReminderField v-model="form.reminders" label="Remind me before each event" :all-day="false" :standard="[]" fixed />
    <template v-if="c && c.writable && usable.length > 1" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
  </FormDialog>
</template>
