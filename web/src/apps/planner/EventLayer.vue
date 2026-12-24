<script setup lang="ts">
import { BottomSheet, Popover } from 'frappe-ui';
import { nextTick, onUnmounted, shallowRef, watch } from 'vue';
import { isMobile } from '../../session.ts';
import EventCard from './EventCard.vue';
import EventDialog from './EventDialog.vue';
import QuickCreate from './QuickCreate.vue';
import ScopeDialog from './ScopeDialog.vue';
import { closeAll, detail, draft, editing, question } from './ui.ts';

/** Shows what ui.ts holds: the card of an event, the small and the full form, and the question about a series. */
const anchor = shallowRef<Element>();
watch(() => Boolean(draft.value), async (on) => {
  if (!on) { anchor.value = undefined; return; }
  await nextTick();
  anchor.value = document.querySelector('[data-draft]') ?? undefined;
  // Without a place on the calendar to stand beside, or on a phone, the full form does it.
  if (isMobile.value || !anchor.value) { const start = draft.value!; draft.value = null; editing.value = { start }; }
});
onUnmounted(closeAll);
</script>
<template>
  <BottomSheet v-if="isMobile" :open="Boolean(detail)" title="Event" @update:open="(o) => { if (!o) detail = null; }"><EventCard v-if="detail" :item="detail.item" /></BottomSheet>
  <Popover v-else-if="detail" :key="`${detail.item.event}/${detail.item.origin}`" open trigger="manual" :reference="detail.el" side="right" align="start" :offset="6" @update:open="(o) => { if (!o) detail = null; }"><EventCard :item="detail.item" /></Popover>
  <Popover v-if="draft && anchor" open trigger="manual" :reference="anchor" side="right" align="start" :offset="6" @update:open="(o) => { if (!o) draft = null; }"><QuickCreate /></Popover>
  <EventDialog v-if="editing" v-bind="editing" @close="editing = null" />
  <ScopeDialog v-if="question" :verb="question.verb" :choices="question.choices" @answer="question.answer" />
</template>
