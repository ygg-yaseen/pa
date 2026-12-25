<script setup>
import { Radio, RadioGroup, toast } from 'frappe-ui';
import { ref } from 'vue';
import { post } from '#base/api.js';
import FormDialog from '#base/components/FormDialog.vue';
import { bump, reloadMeta } from '#modules/planner/web/meta.js';
import { base, reloadGoogle } from './google.js';

/** `waiting`: changes that have not reached Google, in words */
defineProps({ waiting: String });
const emit = defineEmits(['close']);
const keep = ref('yes');
async function run() {
  await post(`${base}/disconnect`, { keep: keep.value === 'yes' });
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
