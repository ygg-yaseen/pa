<script setup>
import { KeyboardShortcutsDialog, useKeyboardShortcut } from 'frappe-ui';
import { onMounted, onUnmounted, ref } from 'vue';
import PageState from '#base/components/PageState.vue';
import Place from '#base/components/Place.vue';
import EventLayer from './EventLayer.vue';
import { onNews } from './live.js';
import { bump, meta, reloadMeta } from './meta.js';
import './planner.css';
import { anyOpen, searching, undoLast } from './ui.js';

const error = ref('');
const load = () => reloadMeta().then(() => { error.value = ''; }, (e) => { error.value = e.message; });
let stop = () => {};
onMounted(() => {
  void load();
  stop = onNews((m) => { if (m.meta) void load(); if (m.events) bump(); });
});
onUnmounted(() => { stop(); meta.value = null; });

/* These work on every page of the planner. */
const help = ref(false), free = () => !anyOpen() && !help.value;
useKeyboardShortcut({ combo: 'Slash', description: 'Search', group: 'Planner', enabled: free, handler: () => { searching.value = true; } });
useKeyboardShortcut({ combo: 'Mod+Z', description: 'Undo the last change', group: 'Planner', enabled: free, handler: undoLast });
useKeyboardShortcut({ combo: 'Shift+Slash', description: 'Show the shortcuts', group: 'Planner', enabled: free, handler: () => { help.value = true; } });
</script>
<template>
  <template v-if="meta"><RouterView v-slot="{ Component, route }"><component :is="Component" :key="route.path" /></RouterView><EventLayer /><Place name="planner" /><KeyboardShortcutsDialog v-model:open="help" /></template>
  <PageState v-else :error="error" @retry="load" />
</template>
