<script setup lang="ts">
import { Select, toast } from 'frappe-ui';
import { computed, ref } from 'vue';
import { del, post } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { plural } from '../../format.ts';
import { bump, reloadMeta, settings, usable } from './meta.ts';
import { base, type Calendar } from './types.ts';

/** Takes the events of a calendar that is only in PA to one of Google's. */
const props = defineProps<{ calendar: Calendar }>();
const emit = defineEmits<{ close: [] }>();
const there = computed(() => usable.value.filter((c) => c.google_id));
const to = ref(String((there.value.find((c) => c.id === settings.value.default_calendar) ?? there.value[0])?.id ?? ''));
async function run() {
  const { moved } = await post<{ moved: number }>(`${base}/calendars/${props.calendar.id}/move`, { to: Number(to.value) });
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
