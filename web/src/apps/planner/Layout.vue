<script setup lang="ts">
import { KeyboardShortcutsDialog, useKeyboardShortcut } from 'frappe-ui';
import { onMounted, onUnmounted, ref } from 'vue';
import PageState from '../../components/PageState.vue';
import EventLayer from './EventLayer.vue';
import { bump, meta, reloadMeta } from './meta.ts';
import './planner.css';
import { base } from './types.ts';
import { anyOpen, searching, undoLast } from './ui.ts';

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

/* These work on every page of the planner. */
const help = ref(false), free = () => !anyOpen() && !help.value;
useKeyboardShortcut({ combo: 'Slash', description: 'Search', group: 'Planner', enabled: free, handler: () => { searching.value = true; } });
useKeyboardShortcut({ combo: 'Mod+Z', description: 'Undo the last change', group: 'Planner', enabled: free, handler: undoLast });
useKeyboardShortcut({ combo: 'Shift+Slash', description: 'Show the shortcuts', group: 'Planner', enabled: free, handler: () => { help.value = true; } });
</script>
<template>
  <template v-if="meta"><RouterView v-slot="{ Component, route }"><component :is="Component" :key="route.path" /></RouterView><EventLayer /><KeyboardShortcutsDialog v-model:open="help" /></template>
  <PageState v-else :error="error" @retry="load" />
</template>
