<script setup>
import { Button, dialog, TextInput, toast } from 'frappe-ui';
import { reactive } from 'vue';
import { del, patch, post } from '#base/api.js';
import FormDialog from '#base/components/FormDialog.vue';
import Place from '#base/components/Place.vue';
import { base, colorChoices, freeColor } from './basics.js';
import { bump, calendars, reloadMeta, usable } from './meta.js';
import ReminderField from './ReminderField.vue';
import Swatches from './Swatches.vue';

const props = defineProps({ calendar: Object });
const emit = defineEmits(['close']);
const c = props.calendar;
const form = reactive({ name: c?.name ?? '', color: c?.color ?? freeColor(calendars.value), reminders: c?.reminders ?? [10] });
async function run() {
  const id = c?.id ?? (await post(`${base}/calendars`, { name: form.name, color: form.color })).id;
  await patch(`${base}/calendars/${id}`, { name: form.name, color: form.color, reminders: form.reminders ?? [] });
  await reloadMeta();
}
const remove = (close) => dialog.danger({
  title: `Delete ${c.name}?`, message: 'All events in this calendar are deleted with it. This cannot be undone.',
  onConfirm: async () => { await del(`${base}/calendars/${c.id}`); await reloadMeta(); bump(); toast.success('Deleted'); close(); },
});
</script>
<template>
  <FormDialog :title="c ? 'Calendar' : 'New calendar'" :submit="c ? 'Save' : 'Add'" size="md" :run="run" @close="emit('close')">
    <p v-if="c?.google_id" class="text-p-base text-ink-gray-6">This calendar comes from Google. What you choose here only changes how PA shows it.</p>
    <p v-else-if="c?.writable !== false && calendars.some((k) => k.google_id)" class="text-p-base text-ink-gray-6">Events in this calendar stay in PA. For events that should be in Google too, use one of your Google calendars.</p>
    <TextInput v-model="form.name" label="Name" :autofocus="!c" maxlength="100" required />
    <Swatches v-model="form.color" label="Colour" :options="colorChoices(c?.color)" />
    <ReminderField v-model="form.reminders" label="Remind me before each event" :all-day="false" :standard="[]" fixed />
    <template #extra="{ close }">
      <Place v-if="c?.google_id" name="planner/calendar" :calendar="c" :close="close" />
      <Button v-else-if="c?.writable && usable.length > 1" variant="ghost" theme="red" label="Delete" @click="remove(close)" />
    </template>
  </FormDialog>
</template>
