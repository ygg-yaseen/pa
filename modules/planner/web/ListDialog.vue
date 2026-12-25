<script setup>
import { Button, dialog, TextInput, toast } from 'frappe-ui';
import { reactive } from 'vue';
import { del, patch, post } from '#base/api.js';
import FormDialog from '#base/components/FormDialog.vue';
import { base, colorChoices, freeColor } from './basics.js';
import { bump, lists, reloadMeta } from './meta.js';
import Swatches from './Swatches.vue';

const props = defineProps({ list: Object });
const emit = defineEmits(['close', 'added', 'deleted']);
const l = props.list;
const form = reactive({ name: l?.name ?? '', color: l?.color ?? freeColor(lists.value) });
async function run() {
  if (l) await patch(`${base}/lists/${l.id}`, form);
  else emit('added', (await post(`${base}/lists`, form)).id);
  await reloadMeta();
}
const remove = (close) => dialog.danger({
  title: `Delete ${l.name}?`, message: 'All tasks in this list are deleted with it, the finished ones too. This cannot be undone.',
  onConfirm: async () => { await del(`${base}/lists/${l.id}`); emit('deleted'); await reloadMeta(); bump(); toast.success('Deleted'); close(); },
});
</script>
<template>
  <FormDialog :title="l ? 'List' : 'New list'" :submit="l ? 'Save' : 'Add'" size="md" :run="run" @close="emit('close')">
    <TextInput v-model="form.name" label="Name" :autofocus="!l" maxlength="100" placeholder="Home, Work, Shopping" required />
    <Swatches v-model="form.color" label="Colour" :options="colorChoices(l?.color)" />
    <template v-if="l && lists.length > 1" #extra="{ close }"><Button variant="ghost" theme="red" label="Delete" @click="remove(close)" /></template>
  </FormDialog>
</template>
