<script setup lang="ts">
import { KeyboardShortcutsDialog, useKeyboardShortcut } from 'frappe-ui';
import { onMounted, onUnmounted, ref } from 'vue';
import PageState from '../../components/PageState.vue';
import EventLayer from './EventLayer.vue';
import { google, reloadGoogle, syncNow } from './google.ts';
import { onNews } from './live.ts';
import { bump, meta, reloadMeta } from './meta.ts';
import './planner.css';
import { anyOpen, searching, undoLast } from './ui.ts';

const error = ref('');
const load = () => reloadMeta().then(() => { error.value = ''; }, (e) => { error.value = e.message; });
let stop = () => {};
/** Whoever comes back to PA sees at once what is new in Google. */
let looked = Date.now();
function back() {
  if (!google.value?.connected || Date.now() - looked < 20_000) return;
  looked = Date.now();
  void syncNow(true).catch(() => {});
}
onMounted(() => {
  void load(); void reloadGoogle();
  stop = onNews((m) => { if (m.meta) void load(); if (m.events) bump(); if (m.meta || m.google || google.value?.connected) void reloadGoogle(); });
  window.addEventListener('focus', back);
});
onUnmounted(() => { stop(); window.removeEventListener('focus', back); meta.value = null; google.value = null; });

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
