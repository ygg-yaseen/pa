<script setup lang="ts">
import { Button, Popover, Select, useKeyboardShortcut } from 'frappe-ui';
import { computed, ref, useTemplateRef, watch } from 'vue';
import AppHeader from '../../components/AppHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageState from '../../components/PageState.vue';
import Sheet from '../../components/Sheet.vue';
import { useQuery } from '../../query.ts';
import { isMobile, slim } from '../../session.ts';
import { useZone } from './carry.ts';
import { todayDay } from './dates.ts';
import Finished from './Finished.vue';
import { lists } from './meta.ts';
import TaskAdd from './TaskAdd.vue';
import TaskGroup from './TaskGroup.vue';
import { byDay, byPriority, type Group, placeTask, putAllOn, useTasks } from './tasks.ts';
import TaskSide from './TaskSide.vue';
import { anyOpen, editing, makeWay, searching, taskForm } from './ui.ts';

const { q, set } = useQuery();
const list = computed(() => lists.value.find((l) => String(l.id) === q('list')) ?? null);
const { data, tasks, error, reload } = useTasks(() => 'open=1');
const mine = computed(() => (list.value ? tasks.value.filter((t) => t.list_id === list.value!.id) : tasks.value));

/** A reminder leads here with its task. */
const sought = ref('');
watch(() => q('task'), (id) => { if (id) { sought.value = id; void set({ task: '' }); } }, { immediate: true });
watch([sought, data, editing, taskForm], () => {
  if (!sought.value || !data.value || !makeWay()) return;
  const task = tasks.value.find((t) => String(t.id) === sought.value);
  sought.value = '';
  if (task) taskForm.value = { task };
}, { immediate: true });

/** A list keeps the order somebody gave it; all lists together go by day. */
type Order = 'own' | 'day' | 'priority';
const kept = ref<Order>((localStorage.getItem('pa-planner-order') as Order | null) ?? 'own');
const order = computed<Order>({ get: () => (!list.value && kept.value === 'own' ? 'day' : kept.value), set: (v) => { kept.value = v; localStorage.setItem('pa-planner-order', v); } });
const orders = computed(() => [...(list.value ? [{ label: 'My order', value: 'own' }] : []), { label: 'By day', value: 'day' }, { label: 'By priority', value: 'priority' }]);
const groups = computed<Group[]>(() => (order.value === 'own' ? [{ key: 'own', name: '', tasks: mine.value }] : order.value === 'day' ? byDay(mine.value, todayDay()) : byPriority(mine.value)));

/* Dragging a task to another place in its list. */
const body = useTemplateRef('body'), gap = ref<{ at: number; top: number } | null>(null);
useZone({
  over(e, t) {
    if (order.value !== 'own' || !body.value) return false;
    const rows = [...body.value.querySelectorAll<HTMLElement>('[data-task]')], box = body.value.getBoundingClientRect();
    if (!rows.length || e.clientX < box.left || e.clientX > box.right || e.clientY < box.top - 20 || e.clientY > box.bottom + 40) return false;
    const spots = rows.map((r) => r.getBoundingClientRect()), before = spots.findIndex((r) => e.clientY < r.top + r.height / 2), at = before < 0 ? rows.length : before;
    const was = mine.value.findIndex((x) => x.id === t.id);
    if (at === was || at === was + 1) { gap.value = null; return true; }
    gap.value = { at, top: (at < rows.length ? spots[at].top : spots.at(-1)!.bottom) - box.top };
    return true;
  },
  out() { gap.value = null; },
  drop(t) { if (gap.value && list.value) void placeTask(t, list.value.id, mine.value[gap.value.at]?.id ?? null); },
});

const add = useTemplateRef('add'), side = ref(false), finished = ref(false);
const pick = (id: number | null) => { side.value = false; finished.value = false; set({ list: id }); };
const beside = computed(() => !isMobile.value && !slim.value);
useKeyboardShortcut({ combo: 'N', description: 'New task', group: 'Tasks', enabled: () => !anyOpen() && !side.value, handler: () => add.value?.focus() });
</script>
<template>
  <AppHeader :title="list?.name ?? 'All tasks'">
    <Select v-model="order" class="w-36" :options="orders" aria-label="Order" />
    <Button variant="ghost" icon="lucide-search" label="Search" tooltip="Search (/)" @click="searching = true" />
    <Popover v-if="!beside" v-model:open="side" align="end">
      <template #trigger><Button variant="ghost" icon="lucide-list" label="Lists" tooltip="Lists" /></template>
      <TaskSide class="w-64 p-3" :list="list?.id ?? null" @pick="pick" />
    </Popover>
    <Button variant="solid" icon-left="lucide-plus" label="New task" @click="taskForm = { start: { list_id: list?.id } }" />
    <template #mobile><Button variant="ghost" icon="lucide-list" label="Lists" @click="side = true" /><Button variant="ghost" icon="lucide-search" label="Search" @click="searching = true" /></template>
  </AppHeader>
  <PageState v-if="!data" :error="error" @retry="reload" />
  <div v-else class="page max-w-3xl">
    <TaskAdd ref="add" :start="{ list_id: list?.id }" :placeholder="list ? `Add a task to ${list.name}` : 'Add a task'" />
    <EmptyState v-if="!mine.length" icon="lucide-circle-check-big" :title="list ? 'Nothing to do in this list' : 'Nothing to do'" text="Type a task above. Days, times and repeats are read from what you write." />
    <div v-else ref="body" class="relative flex flex-col gap-6">
      <TaskGroup v-for="g in groups" :key="g.key" :name="g.name" :tasks="g.tasks" :late="g.key === 'late'" :hide-day="g.key.startsWith('day')" :hide-list="list !== null">
        <template v-if="g.key === 'late'" #actions><Button variant="ghost" label="Move all to today" @click="putAllOn(g.tasks, todayDay())" /></template>
      </TaskGroup>
      <div v-if="gap" class="pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-surface-gray-10" :style="{ top: `${gap.top - 1}px` }" />
    </div>
    <div><Button variant="ghost" :icon-left="finished ? 'lucide-chevron-down' : 'lucide-chevron-right'" :label="finished ? 'Hide finished tasks' : 'Show finished tasks'" :aria-expanded="finished" @click="finished = !finished" /></div>
    <Finished v-if="finished" :list="list?.id ?? null" />
  </div>
  <Teleport v-if="beside" to="#app-side" defer><TaskSide :list="list?.id ?? null" @pick="pick" /></Teleport>
  <Sheet v-if="isMobile" v-model:open="side" title="Lists"><TaskSide class="p-4" :list="list?.id ?? null" @pick="pick" /></Sheet>
</template>
