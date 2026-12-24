<script setup lang="ts">
import { Button, dialog, FormLabel, Select, TabButtons, TextInput, TimePicker, toast } from 'frappe-ui';
import { reactive } from 'vue';
import { del, post, put } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { clockFormat } from './dates.ts';
import { type Habit, oftenText } from './habits.ts';
import Swatches from './Swatches.vue';
import { base, colorChoices, freeColor } from './types.ts';
import Weekdays from './Weekdays.vue';

const props = defineProps<{ habit?: Habit; others: Habit[] }>();
const emit = defineEmits<{ close: [] }>();
const h = props.habit;
const form = reactive({ name: h?.name ?? '', color: h?.color ?? freeColor(props.others), kind: h?.times ? 'times' : 'days', days: new Set(h?.days ?? [0, 1, 2, 3, 4, 5, 6]), times: String(h?.times ?? 3), at: h?.remind_at ?? '' });
const toggle = (d: number) => { if (!form.days.delete(d)) form.days.add(d); };
async function run() {
  const body = { name: form.name, color: form.color, days: form.kind === 'days' ? [...form.days] : null, times: form.kind === 'times' ? Number(form.times) : null, remind_at: form.at || null };
  await (h ? put(`${base}/habits/${h.id}`, body) : post(`${base}/habits`, body));
}
const remove = (close: () => void) => dialog.danger({
  title: `Delete ${h!.name}?`, message: 'The days on which you did it are deleted as well. This cannot be undone.',
  onConfirm: async () => { await del(`${base}/habits/${h!.id}`); toast.success('Deleted'); close(); },
});
</script>
<template>
  <FormDialog :title="h ? 'Habit' : 'New habit'" :submit="h ? 'Save' : 'Add'" size="md" :run="run" @close="emit('close')">
    <TextInput v-model="form.name" label="Name" :autofocus="!h" maxlength="100" placeholder="Read, walk, drink water" required />
    <div class="flex flex-col gap-1.5">
      <FormLabel label="How often" />
      <TabButtons v-model="form.kind" fluid :options="[{ label: 'On certain days', value: 'days' }, { label: 'Times a week', value: 'times' }]" />
      <div class="flex min-h-9 items-center pt-1">
        <Weekdays v-if="form.kind === 'days'" :days="form.days" @toggle="toggle" />
        <Select v-else v-model="form.times" class="w-full" aria-label="Times a week" :options="[1, 2, 3, 4, 5, 6, 7].map((times) => ({ label: `${oftenText({ days: null, times })}, on any day${times > 1 ? 's' : ''}`, value: String(times) }))" />
      </div>
    </div>
    <TimePicker v-model="form.at" label="Remind me at" placeholder="No reminder" clearable :interval="15" :format="clockFormat()" />
    <Swatches v-model="form.color" label="Colour" :options="colorChoices(h?.color)" />
    <template v-if="h" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
  </FormDialog>
</template>
