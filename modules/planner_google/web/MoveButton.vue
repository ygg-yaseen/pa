<script setup>
import { Button } from 'frappe-ui';
import { computed, ref } from 'vue';
import { calendars } from '#modules/planner/web/meta.js';
import MoveCalendar from './MoveCalendar.vue';

/** For a calendar that is only in PA */
defineOptions({ inheritAttrs: false });
const props = defineProps({ calendar: Object });
const open = ref(false);
const movable = computed(() => props.calendar.writable && !props.calendar.google_id && calendars.value.some((c) => c.google_id && c.writable));
</script>
<template>
  <Button v-if="movable" v-bind="$attrs" label="Move to Google" @click="open = true" />
  <MoveCalendar v-if="open" :calendar="calendar" @close="open = false" />
</template>
