<script setup>
import EventCard from './EventCard.vue';
import OtherCard from './OtherCard.vue';
import TaskCard from './TaskCard.vue';

/** The card beside whatever was clicked on the calendar. */
defineProps({ of: Object });
</script>
<template>
  <EventCard v-if="of.item" :item="of.item" /><TaskCard v-else-if="of.task" :task="of.task" /><OtherCard v-else-if="of.other" :day="of.other" />
</template>
