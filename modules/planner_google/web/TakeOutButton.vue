<script setup>
import { Button, dialog } from 'frappe-ui';
import { patch } from '#base/api.js';
import { bump, reloadMeta } from '#modules/planner/web/meta.js';
import { base, reloadGoogle } from './google.js';

/** In the dialog of a calendar that comes from Google. `close`: closes that dialog */
const props = defineProps({ calendar: Object, close: Function });
const ask = () => dialog.confirm({
  title: `Take ${props.calendar.name} out of PA?`, message: 'It stays in Google as it is. You can bring it back in the planner’s settings.', confirmLabel: 'Take out',
  onConfirm: async () => { await patch(`${base}/calendars`, { id: props.calendar.google_id, sync: false }); await Promise.all([reloadMeta(), reloadGoogle()]); bump(); props.close(); },
});
</script>
<template><Button variant="ghost" label="Take out of PA" @click="ask" /></template>
