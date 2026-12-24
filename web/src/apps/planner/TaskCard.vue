<script setup lang="ts">
import { Button } from 'frappe-ui';
import { computed } from 'vue';
import DayMenu from './DayMenu.vue';
import { dayOf, whenText } from './dates.ts';
import { listOf } from './meta.ts';
import { describe } from './repeat.ts';
import TaskCheck from './TaskCheck.vue';
import { copyOf, dueText, isDone, lengthText, putOn, removeTask, tick, whenOf } from './tasks.ts';
import { priorities, type TopTask } from './types.ts';
import { detail, taskForm } from './ui.ts';

/** What stands beside a task on the calendar. */
const props = defineProps<{ task: TopTask }>();
const t = computed(() => props.task);
const when = computed(() => (!t.value.due ? '' : t.value.due_time && t.value.minutes ? whenText(whenOf(t.value)) : dueText(t.value.due, t.value.due_time)));
const close = () => { detail.value = null; };
function edit() { const task = t.value; close(); taskForm.value = { task }; }
function copy() { const start = copyOf(t.value); close(); taskForm.value = { start }; }
</script>
<template>
  <article class="flex w-full flex-col gap-3 p-4 sm:w-80" :aria-label="t.title">
    <header class="flex items-start gap-3">
      <TaskCheck :task="t" class="mt-0.5" />
      <div class="min-w-0 flex-1">
        <h2 class="break-words text-lg-semibold text-ink-gray-9" :class="isDone(t) && 'text-ink-gray-5 line-through'">{{ t.title }}</h2>
        <p class="text-p-base text-ink-gray-7">{{ when }}</p>
        <p v-if="t.rule" class="mt-0.5 text-p-sm text-ink-gray-5">{{ describe(t.rule, dayOf(t.due!)) }}</p>
      </div>
      <Button variant="ghost" icon="lucide-x" label="Close" class="-mr-1.5 -mt-1" @click="close" />
    </header>
    <ul v-if="t.steps.length" class="flex max-h-48 flex-col gap-1.5 overflow-y-auto ps-[30px]">
      <li v-for="s in t.steps" :key="s.id" class="flex items-start gap-2 text-p-sm" :class="isDone(s) ? 'text-ink-gray-5 line-through' : 'text-ink-gray-8'"><TaskCheck :task="s" class="mt-px" />{{ s.title }}</li>
    </ul>
    <dl class="flex flex-col gap-2 text-p-sm text-ink-gray-7">
      <div v-if="t.notes" class="flex gap-2.5"><dt><span class="lucide-align-left mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">Notes</span></dt><dd class="max-h-40 min-w-0 overflow-y-auto whitespace-pre-wrap break-words">{{ t.notes }}</dd></div>
      <div v-if="t.priority" class="flex gap-2.5"><dt><span class="lucide-flag mt-0.5 block size-4" :class="priorities[t.priority].tone" /><span class="sr-only">Priority</span></dt><dd>{{ priorities[t.priority].label }} priority</dd></div>
      <div v-if="t.minutes && !t.due_time" class="flex gap-2.5"><dt><span class="lucide-timer mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">Takes</span></dt><dd>{{ lengthText(t.minutes) }}</dd></div>
      <div class="flex gap-2.5"><dt><span class="lucide-list mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">List</span></dt><dd class="min-w-0 truncate">{{ listOf(t.list_id)?.name }}</dd></div>
    </dl>
    <footer class="flex items-center gap-2">
      <Button :variant="isDone(t) ? 'subtle' : 'solid'" :icon-left="isDone(t) ? 'lucide-undo-2' : 'lucide-check'" :label="isDone(t) ? 'Not done' : 'Done'" @click="close(); tick(t)" />
      <Button icon-left="lucide-pencil" label="Edit" @click="edit" />
      <span class="flex-1" />
      <DayMenu :day="t.due ? dayOf(t.due) : null" :repeats="Boolean(t.rule)" @pick="(d) => { close(); putOn(t, d); }" />
      <Button variant="ghost" icon="lucide-copy" label="Duplicate" tooltip="Duplicate" @click="copy" />
      <Button variant="ghost" icon="lucide-trash-2" label="Delete" tooltip="Delete" @click="close(); removeTask(t)" />
    </footer>
  </article>
</template>
