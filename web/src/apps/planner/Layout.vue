<script setup lang="ts">
import { KeyboardShortcutsDialog, useKeyboardShortcut } from 'frappe-ui';
import { onMounted, onUnmounted, ref } from 'vue';
import PageState from '../../components/PageState.vue';
import EventLayer from './EventLayer.vue';
import { google, reloadGoogle, syncNow } from './google.ts';
import { bump, meta, reloadMeta } from './meta.ts';
import './planner.css';
import { base } from './types.ts';
import { anyOpen, searching, undoLast } from './ui.ts';

const error = ref('');
const load = () => reloadMeta().then(() => { error.value = ''; }, (e) => { error.value = e.message; });
/** The server says when something changed, here or in Google Calendar. */
let stream: EventSource | undefined, again: ReturnType<typeof setTimeout> | undefined, missed = false;
function listen() {
  const s = stream = new EventSource(`/api${base}/stream`);
  s.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.meta) void load(); if (m.events) bump(); if (m.meta || m.google || google.value?.connected) void reloadGoogle(); };
  s.onopen = () => { if (missed) { missed = false; void load(); bump(); void reloadGoogle(); } };
  // A browser only tries again by itself as long as it gets no answer at all.
  s.onerror = () => { missed = true; if (s.readyState === EventSource.CLOSED) again = setTimeout(listen, 3000); };
}
/** Whoever comes back to PA sees at once what is new in Google. */
let looked = Date.now();
function back() {
  if (!google.value?.connected || Date.now() - looked < 20_000) return;
  looked = Date.now();
  void syncNow(true).catch(() => {});
}
onMounted(() => {
  void load(); void reloadGoogle(); listen();
  window.addEventListener('focus', back);
});
onUnmounted(() => { clearTimeout(again); stream?.close(); window.removeEventListener('focus', back); meta.value = null; google.value = null; });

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
