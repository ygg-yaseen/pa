<script setup lang="ts">
import { Button, DatePicker, FormLabel, Select, TabButtons, Textarea, TextInput, TimePicker } from 'frappe-ui';
import { computed, reactive, ref } from 'vue';
import FormDialog from '../../components/FormDialog.vue';
import { clockFormat, dayOf } from './dates.ts';
import ListSelect from './ListSelect.vue';
import { lists, settings } from './meta.ts';
import ReminderField from './ReminderField.vue';
import RepeatField from './RepeatField.vue';
import StepsField, { type Step } from './StepsField.vue';
import { addTask, changeTask, lengthText, removeTask } from './tasks.ts';
import { priorities, type TopTask } from './types.ts';
import type { TaskBody } from './ui.ts';

const props = defineProps<{ task?: TopTask; start?: Partial<TaskBody> }>();
const emit = defineEmits<{ close: [] }>();
const t = props.task, from: Partial<TaskBody> = t ? { ...t, steps: undefined } : props.start ?? {};
const form = reactive({
  title: from.title ?? '', notes: from.notes ?? '', list: from.list_id ?? lists.value[0].id, due: from.due ?? '', time: from.due_time ?? '', minutes: from.minutes ?? null,
  rule: from.rule ?? null, priority: from.priority ?? 0, reminders: from.reminders ?? null,
});
const steps = ref<Step[]>(t ? t.steps.map((s) => ({ id: s.id, title: s.title, done: s.done_at !== null })) : props.start?.steps ?? []);
const before = JSON.stringify(steps.value);
const lengths = computed(() => [...new Set([15, 30, 45, 60, 90, 120, 180, 240, ...(form.minutes ? [form.minutes] : [])])].sort((a, b) => a - b).map((m) => ({ label: lengthText(m), value: String(m) })));

async function run() {
  if (!form.title.trim()) throw new Error('What needs doing?');
  const kept = steps.value.map((s) => ({ ...s, title: s.title.trim() })).filter((s) => s.title);
  const body: Omit<TaskBody, 'steps'> = {
    list_id: form.list, title: form.title.trim(), notes: form.notes.trim() || null, due: form.due || null, due_time: (form.due && form.time) || null, minutes: form.minutes,
    rule: form.due ? form.rule : null, priority: form.priority, reminders: form.due && form.time ? form.reminders : null,
  };
  if (!t) { await addTask({ ...body, steps: kept }); return; }
  const changed: Partial<TaskBody> = Object.fromEntries(Object.entries(body).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(t[k as keyof typeof body])));
  if (JSON.stringify(kept) !== before) changed.steps = kept;
  if (Object.keys(changed).length) await changeTask(t, changed);
}
</script>
<template>
  <FormDialog :title="task ? 'Task' : 'New task'" :submit="task ? 'Save' : 'Add'" size="3xl" :run="run" @close="emit('close')">
    <TextInput v-model="form.title" size="md" label="Title" :autofocus="!task" maxlength="1000" placeholder="What needs doing?" />
    <div class="grid gap-x-6 gap-y-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div class="flex min-w-0 flex-col gap-4">
        <StepsField v-model="steps" />
        <Textarea v-model="form.notes" label="Notes" :rows="5" maxlength="8000" />
      </div>
      <div class="flex min-w-0 flex-col gap-4">
        <ListSelect v-model="form.list" label="List" />
        <div class="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
          <DatePicker v-model="form.due" label="Day" format="ddd, D MMM YYYY" placeholder="No day" clearable :week-start="settings.week_start ? 'monday' : 'sunday'" />
          <TimePicker v-if="form.due" v-model="form.time" label="Time" placeholder="Any time" clearable :interval="15" :format="clockFormat()" />
        </div>
        <RepeatField v-if="form.due" v-model="form.rule" :start="dayOf(form.due)" />
        <Select label="Takes" :model-value="form.minutes ? String(form.minutes) : 'none'" :options="[{ label: 'Not set', value: 'none' }, ...lengths]" @update:model-value="(v) => { form.minutes = v === 'none' ? null : Number(v); }" />
        <div class="flex flex-col gap-1.5"><FormLabel label="Priority" /><TabButtons :model-value="String(form.priority)" fluid :options="priorities.map((p) => ({ label: p.label, value: String(p.value) }))" @update:model-value="(v) => { form.priority = Number(v); }" /></div>
        <ReminderField v-if="form.due && form.time" v-model="form.reminders" :all-day="false" :standard="[0]" usual="When it is due" />
      </div>
    </div>
    <template v-if="t" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="close(); removeTask(t)" /></template>
  </FormDialog>
</template>
