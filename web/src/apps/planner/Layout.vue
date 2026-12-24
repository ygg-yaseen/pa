<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import PageState from '../../components/PageState.vue';
import EventLayer from './EventLayer.vue';
import { bump, meta, reloadMeta } from './meta.ts';
import './planner.css';
import { base } from './types.ts';

const error = ref('');
const load = () => reloadMeta().then(() => { error.value = ''; }, (e) => { error.value = e.message; });
let stream: EventSource | undefined;
onMounted(() => {
  void load();
  // The server says when something changed, here or in Google Calendar.
  stream = new EventSource(`/api${base}/stream`);
  stream.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.meta) void load(); if (m.events) bump(); };
});
onUnmounted(() => { stream?.close(); meta.value = null; });
</script>
<template>
  <template v-if="meta"><RouterView v-slot="{ Component, route }"><component :is="Component" :key="route.path" /></RouterView><EventLayer /></template>
  <PageState v-else :error="error" @retry="load" />
</template>
