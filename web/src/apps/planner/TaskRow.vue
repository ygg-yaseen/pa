<script setup lang="ts">
import { Button, Dropdown } from 'frappe-ui';
import { computed, ref } from 'vue';
import { carried, pickUp } from './carry.ts';
import DayMenu from './DayMenu.vue';
import { clock, dayOf, now, toMinutes } from './dates.ts';
import { listOf, lists } from './meta.ts';
import { describe } from './repeat.ts';
import TaskCheck from './TaskCheck.vue';
import { copyOf, dueText, isDone, isLate, lengthText, moveTo, putOn, removeTask } from './tasks.ts';
import { priorities, type TopTask } from './types.ts';
import { taskForm } from './ui.ts';

/** One task in a list. It can be picked up and put down on a day, on another list, or elsewhere in its own list. */
const props = defineProps<{ task: TopTask; hideDay?: boolean; hideList?: boolean; small?: boolean }>();
const t = computed(() => props.task);
const done = computed(() => isDone(t.value)), late = computed(() => isLate(t.value, now.value));
const due = computed(() => (!t.value.due ? '' : !props.hideDay ? dueText(t.value.due, t.value.due_time) : t.value.due_time ? clock(toMinutes(t.value.due_time)) : ''));
const unfolded = ref(false);
const edit = () => { taskForm.value = { task: t.value }; };
const menu = computed(() => [
  { label: 'Edit', icon: 'lucide-pencil', onClick: edit }, { label: 'Duplicate', icon: 'lucide-copy', onClick: () => { taskForm.value = { start: copyOf(t.value) }; } },
  ...(lists.value.length > 1 ? [{ label: 'Move to', icon: 'lucide-folder-input', submenu: lists.value.filter((l) => l.id !== t.value.list_id).map((l) => ({ label: l.name, onClick: () => { void moveTo(t.value, l.id, l.name); } })) }] : []),
  { label: 'Delete', icon: 'lucide-trash-2', theme: 'red' as const, onClick: () => { void removeTask(t.value); } },
]);
</script>
<template>
  <li class="pl-row group" :class="carried?.task.id === t.id && 'opacity-40'" :data-task="t.id">
    <div class="flex select-none items-start gap-2.5 rounded-4 px-2 py-2 group-hover:bg-surface-gray-1" @pointerdown="pickUp($event, t)">
      <TaskCheck :task="t" class="mt-px" />
      <div class="min-w-0 flex-1">
        <button type="button" class="block w-full rounded-4 text-start text-base text-ink-gray-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :class="[done && 'text-ink-gray-5 line-through', small ? 'line-clamp-2' : 'break-words']" @click="edit">{{ t.title }}</button>
        <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-gray-6 empty:hidden">
          <span v-if="due" class="flex items-center gap-1" :class="late && 'text-ink-red-7'"><span class="size-3.5" :class="hideDay ? 'lucide-clock' : 'lucide-calendar'" aria-hidden="true" />{{ due }}<span v-if="late" class="sr-only"> (late)</span></span>
          <span v-if="t.rule" class="flex items-center gap-1" :title="describe(t.rule, dayOf(t.due!))"><span class="lucide-repeat size-3.5" aria-hidden="true" /><span class="sr-only">{{ describe(t.rule, dayOf(t.due!)) }}</span></span>
          <span v-if="t.minutes" class="flex items-center gap-1"><span class="lucide-timer size-3.5" aria-hidden="true" />{{ lengthText(t.minutes) }}</span>
          <button v-if="t.steps.length" type="button" class="flex items-center gap-1 rounded-4 hover:text-ink-gray-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :aria-expanded="unfolded" :aria-label="`${t.steps.filter(isDone).length} of ${t.steps.length} steps done`" @click="unfolded = !unfolded"><span class="lucide-list-checks size-3.5" aria-hidden="true" />{{ t.steps.filter(isDone).length }}/{{ t.steps.length }}<span class="lucide-chevron-down size-3 transition-transform" :class="unfolded && 'rotate-180'" aria-hidden="true" /></button>
          <span v-if="t.priority" class="flex items-center gap-1"><span class="lucide-flag size-3.5" :class="priorities[t.priority].tone" aria-hidden="true" />{{ priorities[t.priority].label }}</span>
          <span v-if="t.notes" class="lucide-align-left size-3.5" role="img" aria-label="Has notes" title="Has notes" />
          <span v-if="!hideList" class="flex min-w-0 items-center gap-1.5"><span class="size-2 shrink-0 rounded-full" :style="{ background: listOf(t.list_id)?.color }" aria-hidden="true" /><span class="truncate">{{ listOf(t.list_id)?.name }}</span></span>
        </div>
      </div>
      <div class="-my-1 hidden shrink-0 items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:opacity-100 sm:flex [@media(hover:none)]:opacity-100" @pointerdown.stop>
        <DayMenu v-if="!done" :day="t.due ? dayOf(t.due) : null" :repeats="Boolean(t.rule)" @pick="(d) => putOn(t, d)" />
        <Dropdown v-if="!small" :options="menu" align="end"><Button variant="ghost" icon="lucide-ellipsis" label="More" /></Dropdown>
      </div>
    </div>
    <ul v-if="unfolded" class="flex flex-col gap-2 pb-2 pe-2 ps-[38px]">
      <li v-for="s in t.steps" :key="s.id" class="flex items-start gap-2.5 text-base" :class="isDone(s) ? 'text-ink-gray-5 line-through' : 'text-ink-gray-7'"><TaskCheck :task="s" />{{ s.title }}</li>
    </ul>
  </li>
</template>
