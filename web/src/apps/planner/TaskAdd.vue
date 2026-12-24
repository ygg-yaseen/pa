<script setup lang="ts">
import { Button, ErrorMessage } from 'frappe-ui';
import { computed, ref, useTemplateRef, watch } from 'vue';
import { dateOf, dayOf, minutesOf, now, toClock, todayDay } from './dates.ts';
import { listOf, lists } from './meta.ts';
import { type Part, readQuick } from './quick.ts';
import { describe } from './repeat.ts';
import { addTask, dueText, lengthText } from './tasks.ts';
import { priorities } from './types.ts';
import { type TaskBody, taskForm } from './ui.ts';

/** One line adds a task: days, times, repeats, lists and priorities are read from the words. `start` holds what is taken for granted here. */
const props = defineProps<{ start?: Partial<TaskBody>; placeholder?: string }>();
const line = ref(''), skip = ref<Part[]>([]), error = ref(''), busy = ref(false), inside = ref(false);
const input = useTemplateRef('input');
watch(line, (v) => { error.value = ''; if (!v.trim()) skip.value = []; });
const read = computed(() => readQuick(line.value, { today: todayDay(), now: minutesOf(now.value), day: props.start?.due ? dayOf(props.start.due) : undefined, lists: lists.value, skip: skip.value }));
const body = computed<Partial<TaskBody> & { title: string }>(() => {
  const q = read.value;
  return {
    ...props.start, title: q.title, ...(q.due === null ? {} : { due: dateOf(q.due), due_time: q.time === null ? null : toClock(q.time) }), ...(q.minutes ? { minutes: q.minutes } : {}),
    ...(q.rule ? { rule: q.rule } : {}), ...(q.priority ? { priority: q.priority } : {}), ...(q.list ? { list_id: q.list } : {}),
  };
});
/** What was understood, as something to look at and to take back. */
const chips = computed(() => {
  const q = read.value, all: { parts: Part[]; icon: string; tone?: string; text: string }[] = [];
  if (q.rule) all.push({ parts: ['rule'], icon: 'lucide-repeat', text: describe(q.rule, q.due!) });
  if (q.due !== null) all.push({ parts: q.rule ? ['due', 'time', 'rule'] : ['due', 'time'], icon: 'lucide-calendar', text: dueText(dateOf(q.due), q.time === null ? null : toClock(q.time)) });
  if (q.minutes) all.push({ parts: ['minutes'], icon: 'lucide-timer', text: lengthText(q.minutes) });
  if (q.priority) all.push({ parts: ['priority'], icon: 'lucide-flag', tone: priorities[q.priority].tone, text: priorities[q.priority].label });
  if (q.list) all.push({ parts: ['list'], icon: 'lucide-list', text: listOf(q.list)?.name ?? '' });
  return all;
});
async function add() {
  if (busy.value || !line.value.trim()) return;
  if (!body.value.title) { error.value = 'What needs doing?'; return; }
  busy.value = true;
  const { due, due_time = null } = body.value;
  try { await addTask(body.value, due ? `Added for ${dueText(due, due_time).replace(/^To/, 'to')}` : 'Added'); line.value = ''; } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; input.value?.focus(); }
}
function more() { taskForm.value = { start: body.value }; line.value = ''; }
const leave = (e: FocusEvent) => { if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) inside.value = false; };
defineExpose({ focus: () => input.value?.focus() });
</script>
<template>
  <!-- It opens over what is below, so that nothing moves under the pointer when it closes. -->
  <div class="relative h-[42px]" :class="(inside || line) && 'z-20'">
  <form class="absolute inset-x-0 top-0 rounded-6 border bg-surface-elevation-2 transition-colors" :class="inside || line ? 'border-outline-gray-4 shadow-lg' : 'border-outline-gray-2 hover:border-outline-gray-3'" aria-label="Add a task" @submit.prevent="add" @focusin="inside = true" @focusout="leave">
    <div class="flex items-center gap-2.5 px-3">
      <span class="lucide-plus size-4 shrink-0 text-ink-gray-5" aria-hidden="true" />
      <input ref="input" v-model="line" type="text" maxlength="1000" autocomplete="off" enterkeyhint="done" aria-label="Add a task" :placeholder="placeholder ?? 'Add a task'" class="h-10 min-w-0 flex-1 border-0 bg-transparent px-0 text-base text-ink-gray-9 outline-none placeholder:text-ink-gray-5 focus:ring-0" @keydown.esc="line ? (line = '', $event.stopPropagation()) : input?.blur()">
    </div>
    <div v-if="inside || line" class="flex items-end gap-2 px-3 pb-2.5">
      <div class="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-1.5" aria-live="polite">
        <span v-for="c in chips" :key="c.icon" class="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full bg-surface-gray-3 pe-0.5 ps-2 text-sm text-ink-gray-8"><span class="size-3.5 shrink-0" :class="[c.icon, c.tone ?? 'text-ink-gray-6']" aria-hidden="true" /><span class="truncate">{{ c.text }}</span><button type="button" class="grid size-5 shrink-0 place-items-center rounded-full text-ink-gray-5 hover:bg-surface-gray-4 hover:text-ink-gray-8" :aria-label="`Not ${c.text}: keep the words in the title`" @click="skip = [...skip, ...c.parts]; input?.focus()"><span class="lucide-x size-3" aria-hidden="true" /></button></span>
        <span v-if="!chips.length" class="text-sm text-ink-gray-5">Try “Call mum sunday 5pm” or “Pay rent every month on the 1st !high”</span>
      </div>
      <Button v-if="line.trim()" variant="ghost" icon="lucide-maximize-2" label="More options" tooltip="More options" @click="more" /><Button v-if="line.trim()" variant="solid" type="submit" label="Add" :loading="busy" />
    </div>
    <ErrorMessage v-if="error" class="px-3 pb-2.5" :message="error" />
  </form>
  </div>
</template>
