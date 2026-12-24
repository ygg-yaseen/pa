<script setup lang="ts">
import { Button, FormLabel } from 'frappe-ui';
import { nextTick, useTemplateRef } from 'vue';

/** The steps of a task: Enter adds the next one, and several pasted lines become several steps. */
export type Step = { id?: number; title: string; done: boolean };
const steps = defineModel<Step[]>({ required: true });
const list = useTemplateRef<HTMLElement>('list');
const focus = async (i: number) => { await nextTick(); list.value?.querySelectorAll('input')[i]?.focus(); };
const set = (i: number, o: Partial<Step>) => { steps.value = steps.value.map((s, n) => (n === i ? { ...s, ...o } : s)); };
const fresh = (title: string): Step => ({ title, done: false });
/** In one go: a second change would not see the first one yet. */
function put(at: number, gone: number, added: Step[]) { steps.value = steps.value.toSpliced(at, gone, ...added); void focus(at + added.length - 1); }
const add = (after = steps.value.length - 1) => put(after + 1, 0, [fresh('')]);
function drop(i: number) { steps.value = steps.value.toSpliced(i, 1); void focus(Math.max(0, i - 1)); }
function paste(e: ClipboardEvent, i: number) {
  const lines = (e.clipboardData?.getData('text') ?? '').split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean), here = steps.value[i];
  if (lines.length < 2) return;
  e.preventDefault();
  if (here.title) put(i + 1, 0, lines.map(fresh)); else put(i, 1, [{ ...here, title: lines[0] }, ...lines.slice(1).map(fresh)]);
}
</script>
<template>
  <div class="flex flex-col gap-1">
    <FormLabel label="Steps" />
    <ul v-if="steps.length" ref="list" class="flex flex-col">
      <li v-for="(s, i) in steps" :key="s.id ?? `new${i}`" class="group flex items-center gap-2 border-b border-outline-gray-1">
        <button type="button" role="checkbox" :aria-checked="s.done" :aria-label="`${s.title || 'Step'}: done`" class="pl-tick text-ink-gray-5" :class="{ done: s.done }" @click="set(i, { done: !s.done })"><span class="lucide-check" aria-hidden="true" /></button>
        <input :value="s.title" type="text" maxlength="1000" :aria-label="`Step ${i + 1}`" class="h-8 min-w-0 flex-1 border-0 bg-transparent px-0 text-base text-ink-gray-8 outline-none focus:ring-0" :class="s.done && 'text-ink-gray-5 line-through'" @input="set(i, { title: ($event.target as HTMLInputElement).value })"
          @keydown.enter.prevent="s.title.trim() && add(i)" @keydown.backspace="!s.title && ($event.preventDefault(), drop(i))" @paste="paste($event, i)">
        <Button variant="ghost" icon="lucide-x" label="Remove step" class="opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" @click="drop(i)" />
      </li>
    </ul>
    <div><Button variant="ghost" icon-left="lucide-plus" label="Add a step" class="-ms-1.5" @click="add()" /></div>
  </div>
</template>
