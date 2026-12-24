<script setup lang="ts">
import { Radio, RadioGroup, toast } from 'frappe-ui';
import { ref } from 'vue';
import { post } from '../../api.ts';
import FormDialog from '../../components/FormDialog.vue';
import { reloadGoogle } from './google.ts';
import { bump, reloadMeta } from './meta.ts';
import { base } from './types.ts';

/** `waiting`: changes that have not reached Google, in words */
defineProps<{ waiting: string }>();
const emit = defineEmits<{ close: [] }>();
const keep = ref('yes');
async function run() {
  await post(`${base}/google/disconnect`, { keep: keep.value === 'yes' });
  await Promise.all([reloadMeta(), reloadGoogle()]);
  bump();
  toast.success('Google Calendar is disconnected');
}
</script>
<template>
  <FormDialog title="Disconnect Google Calendar?" submit="Disconnect" size="md" danger :run="run" @close="emit('close')">
    <p class="text-p-base text-ink-gray-7">PA can no longer see or change your Google Calendar. Everything in Google stays as it is.<template v-if="waiting"> {{ waiting }} you made here did not reach Google yet.</template></p>
    <RadioGroup v-model="keep" padded aria-label="What happens in PA">
      <Radio value="yes" label="Keep a copy of the events in PA" description="Should you connect again later, delete the copy. Otherwise PA shows these events twice." /><Radio value="no" label="Remove Google’s calendars from PA" />
    </RadioGroup>
  </FormDialog>
</template>
