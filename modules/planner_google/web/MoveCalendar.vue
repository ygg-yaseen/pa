<script setup>
import { Select, toast } from 'frappe-ui';
import { computed, ref } from 'vue';
import { del, post } from '#base/api.js';
import FormDialog from '#base/components/FormDialog.vue';
import { plural } from '#base/format.js';
import { base } from '#modules/planner/web/basics.js';
import { bump, reloadMeta, settings, usable } from '#modules/planner/web/meta.js';

/** Takes the events of a calendar that is only in PA to one of Google's. */
const props = defineProps({ calendar: Object });
const emit = defineEmits(['close']);
const there = computed(() => usable.value.filter((c) => c.google_id));
const to = ref(String((there.value.find((c) => c.id === settings.value.default_calendar) ?? there.value[0])?.id ?? ''));
async function run() {
  const { moved } = await post(`${base}/calendars/${props.calendar.id}/move`, { to: Number(to.value) });
  await del(`${base}/calendars/${props.calendar.id}`);
  await reloadMeta();
  bump();
  toast.success(moved ? `${plural(moved, 'event')} on the way to Google` : 'Done');
}
</script>
<template>
  <FormDialog title="Move to Google Calendar" submit="Move" size="md" :run="run" @close="emit('close')">
    <p class="text-p-base text-ink-gray-7">All events in “{{ calendar.name }}” go to a calendar in Google, and “{{ calendar.name }}” is removed from PA.</p>
    <Select v-model="to" label="Move the events to" :options="there.map((c) => ({ label: c.name, value: String(c.id) }))" />
  </FormDialog>
</template>
