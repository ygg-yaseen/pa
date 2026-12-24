<script setup lang="ts">
import EventCard from './EventCard.vue';
import OtherCard from './OtherCard.vue';
import TaskCard from './TaskCard.vue';
import type { detail } from './ui.ts';

/** The card beside whatever was clicked on the calendar. */
defineProps<{ of: NonNullable<typeof detail.value> }>();
</script>
<template>
  <EventCard v-if="of.item" :item="of.item" /><TaskCard v-else-if="of.task" :task="of.task" /><OtherCard v-else-if="of.other" :day="of.other" />
</template>
