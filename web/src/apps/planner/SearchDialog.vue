<script setup lang="ts">
import { Dialog, TextInput } from 'frappe-ui';
import { ref, watch } from 'vue';
import { get } from '../../api.ts';
import { dayOf, dayText, spanOf, todayDay, whenText } from './dates.ts';
import { hexOf, listOf } from './meta.ts';
import TaskCheck from './TaskCheck.vue';
import { dueText, isDone, nest } from './tasks.ts';
import { base, type Item, type Task, type TopTask } from './types.ts';
import { itemKey } from './ui.ts';

type Note = { day: string; text: string };
const emit = defineEmits<{ close: []; event: [Item]; task: [TopTask]; note: [string] }>();
const open = ref(true), words = ref(''), found = ref<{ events: Item[]; tasks: TopTask[]; notes: Note[] } | null>(null), error = ref('');
let turn = 0, then = () => emit('close');
watch(words, async (w) => {
  const mine = ++turn;
  if (!w.trim()) { found.value = null; return; }
  await new Promise((r) => setTimeout(r, 120)); // wait for the next letter
  if (mine !== turn) return;
  try { const r = await get<{ events: Item[]; tasks: Task[]; notes: Note[] }>(`${base}/search?q=${encodeURIComponent(w.trim())}`); if (mine === turn) { found.value = { ...r, tasks: nest(r.tasks) }; error.value = ''; } } catch (e) { error.value = (e as Error).message; }
});
const pickEvent = (i: Item) => { then = () => emit('event', i); open.value = false; };
const pickTask = (t: TopTask) => { then = () => emit('task', t); open.value = false; };
const pickNote = (n: Note) => { then = () => emit('note', n.day); open.value = false; };
function first() { const f = found.value; if (f?.events[0]) pickEvent(f.events[0]); else if (f?.tasks[0]) pickTask(f.tasks[0]); else if (f?.notes[0]) pickNote(f.notes[0]); }
const old = (i: Item) => spanOf(i).last < todayDay();
</script>
<template>
  <Dialog v-model:open="open" title="Search" size="xl" position="top" @after-leave="then()">
    <TextInput v-model="words" size="md" autofocus placeholder="Title, place or notes" aria-label="Search" @keydown.enter.prevent="first"><template #prefix><span class="lucide-search size-4 text-ink-gray-5" aria-hidden="true" /></template></TextInput>
    <div class="mt-3 flex max-h-[calc(80vh-12.5rem)] min-h-24 flex-col gap-1 overflow-y-auto" aria-live="polite">
      <p v-if="error" class="p-2 text-base text-ink-red-6">{{ error }}</p>
      <p v-else-if="!found" class="p-2 text-base text-ink-gray-5">Type to find an event, a task or a note.</p>
      <p v-else-if="!found.events.length && !found.tasks.length && !found.notes.length" class="p-2 text-base text-ink-gray-5">Nothing found.</p>
      <h3 v-if="found?.events.length" class="px-1.5 pt-1 text-sm-medium text-ink-gray-5">Events</h3>
      <button v-for="i in found?.events ?? []" :key="itemKey(i)" type="button" class="pl-event shrink-0 p-1.5" :class="old(i) && 'over'" :style="{ '--hex': hexOf(i) }" @click="pickEvent(i)">
        <span class="min-w-0 flex-1"><span class="block truncate text-base-medium">{{ i.title || '(No title)' }}</span><span class="block truncate text-sm text-ink-gray-6">{{ i.repeats ? `${old(i) ? 'Last' : 'Next'}: ` : '' }}{{ whenText(i) }}<template v-if="i.location"> · {{ i.location }}</template></span></span>
      </button>
      <h3 v-if="found?.tasks.length" class="px-1.5 pt-2 text-sm-medium text-ink-gray-5">Tasks</h3>
      <button v-for="t in found?.tasks ?? []" :key="t.id" type="button" class="flex shrink-0 items-start gap-2.5 rounded-4 p-1.5 text-start hover:bg-surface-gray-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" @click="pickTask(t)">
        <TaskCheck :task="t" inner class="mt-0.5" /><span class="min-w-0 flex-1"><span class="block truncate text-base-medium" :class="isDone(t) && 'text-ink-gray-5 line-through'">{{ t.title }}</span><span class="block truncate text-sm text-ink-gray-6">{{ [t.due && dueText(t.due, t.due_time), listOf(t.list_id)?.name].filter(Boolean).join(' · ') }}</span></span>
      </button>
      <h3 v-if="found?.notes.length" class="px-1.5 pt-2 text-sm-medium text-ink-gray-5">Notes</h3>
      <button v-for="n in found?.notes ?? []" :key="n.day" type="button" class="flex shrink-0 items-start gap-2.5 rounded-4 p-1.5 text-start hover:bg-surface-gray-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" @click="pickNote(n)">
        <span class="lucide-notebook-pen mt-0.5 size-4 shrink-0 text-ink-gray-5" aria-hidden="true" /><span class="min-w-0 flex-1"><span class="line-clamp-2 text-base text-ink-gray-8">{{ n.text }}</span><span class="block text-sm text-ink-gray-6">{{ dayText(dayOf(n.day)) }}</span></span>
      </button>
    </div>
  </Dialog>
</template>
