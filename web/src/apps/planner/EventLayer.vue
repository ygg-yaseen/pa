<script setup lang="ts">
import { BottomSheet, Popover } from 'frappe-ui';
import { useRoute, useRouter } from 'vue-router';
import { nextTick, onUnmounted, shallowRef, watch } from 'vue';
import { isMobile } from '../../session.ts';
import { carried } from './carry.ts';
import { dateOf, spanOf } from './dates.ts';
import EventCard from './EventCard.vue';
import EventDialog from './EventDialog.vue';
import QuickCreate from './QuickCreate.vue';
import ScopeDialog from './ScopeDialog.vue';
import SearchDialog from './SearchDialog.vue';
import TaskCard from './TaskCard.vue';
import TaskForm from './TaskForm.vue';
import type { Item } from './types.ts';
import { closeAll, detail, draft, editing, question, searching, taskForm, wanted } from './ui.ts';

/** Shows what ui.ts holds: the card of an event or a task, the small and the full forms, search, and the question about a series. */
const anchor = shallowRef<Element>();
watch(() => Boolean(draft.value), async (on) => {
  if (!on) { anchor.value = undefined; return; }
  await nextTick();
  anchor.value = document.querySelector('[data-draft]') ?? undefined;
  // Without a place on the calendar to stand beside, or on a phone, the full form does it.
  if (isMobile.value || !anchor.value) { const start = draft.value!; draft.value = null; editing.value = { start }; }
});
onUnmounted(closeAll);
const route = useRoute(), router = useRouter();
/** A found event opens on the calendar, wherever somebody was looking for it. */
function find(i: Item) {
  searching.value = false;
  wanted.value = i;
  if (route.path !== '/planner/calendar') void router.push({ path: '/planner/calendar', query: { date: dateOf(spanOf(i).day) } });
}
</script>
<template>
  <BottomSheet v-if="isMobile" :open="Boolean(detail)" :aria-label="detail?.task ? 'Task' : 'Event'" @update:open="(o) => { if (!o) detail = null; }"><EventCard v-if="detail?.item" :item="detail.item" /><TaskCard v-else-if="detail?.task" :task="detail.task" /></BottomSheet>
  <Popover v-else-if="detail" :key="detail.key" open trigger="manual" :reference="detail.el" side="right" align="start" :offset="6" @update:open="(o) => { if (!o) detail = null; }"><EventCard v-if="detail.item" :item="detail.item" /><TaskCard v-else-if="detail.task" :task="detail.task" /></Popover>
  <Popover v-if="draft && anchor" open trigger="manual" :reference="anchor" side="right" align="start" :offset="6" @update:open="(o) => { if (!o) draft = null; }"><QuickCreate /></Popover>
  <EventDialog v-if="editing" v-bind="editing" @close="editing = null" />
  <ScopeDialog v-if="question" :verb="question.verb" :choices="question.choices" @answer="question.answer" />
  <TaskForm v-if="taskForm" v-bind="taskForm" @close="taskForm = null" />
  <SearchDialog v-if="searching" @close="searching = false" @event="find" @task="(task) => { searching = false; taskForm = { task }; }" @note="(date) => { searching = false; void router.push({ path: '/planner/today', query: { date }, hash: '#note' }); }" />
  <div v-if="carried" class="pointer-events-none fixed z-50 max-w-56 truncate rounded-4 bg-surface-gray-10 px-2 py-1 text-sm-medium text-ink-base shadow-lg" :style="{ left: `${carried.x + 12}px`, top: `${carried.y + 10}px` }">{{ carried.task.title }}</div>
</template>
