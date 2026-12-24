<script setup lang="ts">
import { Button, dialog, TextInput, toast } from 'frappe-ui';
import { reactive } from 'vue';
import { del, patch, post } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { bump, lists, reloadMeta } from './meta.ts';
import Swatches from './Swatches.vue';
import { base, colorChoices, freeColor, type List } from './types.ts';

const props = defineProps<{ list?: List }>();
const emit = defineEmits<{ close: []; added: [number]; deleted: [] }>();
const l = props.list;
const form = reactive({ name: l?.name ?? '', color: l?.color ?? freeColor(lists.value) });
async function run() {
  if (l) await patch(`${base}/lists/${l.id}`, form);
  else emit('added', (await post<{ id: number }>(`${base}/lists`, form)).id);
  await reloadMeta();
}
const remove = (close: () => void) => dialog.danger({
  title: `Delete ${l!.name}?`, message: 'All tasks in this list are deleted with it, the finished ones too. This cannot be undone.',
  onConfirm: async () => { await del(`${base}/lists/${l!.id}`); emit('deleted'); await reloadMeta(); bump(); toast.success('Deleted'); close(); },
});
</script>
<template>
  <FormDialog :title="l ? 'List' : 'New list'" :submit="l ? 'Save' : 'Add'" size="md" :run="run" @close="emit('close')">
    <TextInput v-model="form.name" label="Name" :autofocus="!l" maxlength="100" placeholder="Home, Work, Shopping" required />
    <Swatches v-model="form.color" label="Colour" :options="colorChoices(l?.color)" />
    <template v-if="l && lists.length > 1" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
  </FormDialog>
</template>
