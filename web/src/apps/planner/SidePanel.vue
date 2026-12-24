<script setup lang="ts">
import { Button, toast } from 'frappe-ui';
import { computed, ref } from 'vue';
import { patch } from '../../api.ts';
import CalendarDialog from './CalendarDialog.vue';
import { google, googleState, syncNow } from './google.ts';
import GoogleRow from './GoogleRow.vue';
import { calendars, meta, reloadMeta, settings } from './meta.ts';
import MiniMonth from './MiniMonth.vue';
import { others } from './others.ts';
import { base, type Calendar, type Settings } from './types.ts';

defineProps<{ day: number; from: number; to: number }>();
const emit = defineEmits<{ pick: [number] }>();
const editing = ref<{ calendar?: Calendar } | null>(null);
/** Shown at once; the server hears about it afterwards. */
async function show(ids: number[], visible: boolean) {
  meta.value!.calendars.forEach((c) => { if (ids.includes(c.id)) c.visible = visible; });
  try { await Promise.all(ids.map((id) => patch(`${base}/calendars/${id}`, { visible }))); } catch (e) { toast.error((e as Error).message); await reloadMeta(); }
}
async function keep(choice: Partial<Settings>) {
  Object.assign(meta.value!.settings, choice);
  try { await patch(`${base}/settings`, choice); } catch (e) { toast.error((e as Error).message); await reloadMeta(); }
}
/** What is not an event: tasks, and what other apps have. */
const extras = computed(() => {
  const { show_tasks, hidden_apps } = settings.value;
  return [{ name: 'Tasks', on: show_tasks, turn: () => keep({ show_tasks: !show_tasks }) }, ...others.value.map(({ id, days }) => {
    const on = !hidden_apps.includes(id);
    return { name: days, on, turn: () => keep({ hidden_apps: on ? [...hidden_apps, id] : hidden_apps.filter((x) => x !== id) }) };
  })];
});
const look = () => { void syncNow().catch((e) => toast.error(e.message)); };
const row = 'flex min-w-0 flex-1 items-center gap-2 rounded-4 px-1.5 py-1.5 text-start text-base text-ink-gray-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3';
</script>
<template>
  <div class="flex flex-col gap-5">
    <MiniMonth :day="day" :from="from" :to="to" @pick="(d) => emit('pick', d)" />
    <section>
      <div class="flex items-center ps-1.5"><h2 class="flex-1 text-base-semibold">Calendars</h2>
        <Button v-if="googleState && !['signed_out', 'api_off'].includes(google?.problem ?? '')" variant="ghost" label="Sync with Google now" :tooltip="googleState.fine && !googleState.busy ? 'In step with Google. Sync now' : googleState.text" @click="look">
          <template #icon><span class="lucide-refresh-cw size-4" :class="googleState.busy && 'animate-spin motion-reduce:animate-none'" aria-hidden="true" /></template>
        </Button>
        <Button variant="ghost" icon="lucide-plus" label="Add a calendar" tooltip="Add a calendar" @click="editing = {}" />
      </div>
      <GoogleRow v-if="google?.connected" />
      <ul class="mt-1 flex flex-col">
        <li v-for="c in calendars" :key="c.id" class="group flex items-center rounded-4 hover:bg-surface-gray-2">
          <button type="button" role="checkbox" :aria-checked="c.visible" :class="row" @click="show([c.id], !c.visible)">
            <span class="grid size-4 shrink-0 place-items-center rounded-[4px] border-2" :style="{ borderColor: c.color, background: c.visible ? c.color : 'transparent' }"><span v-if="c.visible" class="lucide-check size-3 text-white" aria-hidden="true" /></span>
            <span class="truncate">{{ c.name }}</span>
          </button>
          <Button variant="ghost" icon="lucide-pencil" :label="`Change ${c.name}`" class="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" @click="editing = { calendar: c }" />
        </li>
        <li v-for="x in extras" :key="x.name" class="flex rounded-4 hover:bg-surface-gray-2">
          <button type="button" role="checkbox" :aria-checked="x.on" :class="row" @click="x.turn">
            <span class="grid size-4 shrink-0 place-items-center rounded-full border-2" :class="x.on ? 'border-transparent bg-surface-gray-7' : 'border-outline-gray-4'"><span v-if="x.on" class="lucide-check size-3 text-ink-base" aria-hidden="true" /></span>{{ x.name }}
          </button>
        </li>
      </ul>
      <GoogleRow v-if="!google?.connected" />
    </section>
    <CalendarDialog v-if="editing" v-bind="editing" @close="editing = null" />
  </div>
</template>
