<script setup lang="ts">
import { Button, Select } from 'frappe-ui';
import { computed } from 'vue';
import { asking, native, notices } from '../../native.ts';
import { clock, toClock, toMinutes } from './dates.ts';
import { settings } from './meta.ts';
import { others } from './others.ts';
import type { Settings } from './types.ts';

const emit = defineEmits<{ save: [Partial<Settings>] }>();
const says = computed(() => (asking.value ? 'macOS is asking you in the top right corner of the screen. Choose Allow.' : {
  on: 'PA reminds you on this Mac, also while it is closed.',
  ask: 'Let PA show notifications on this Mac, so that reminders arrive even while it is closed.',
  off: 'Notifications are turned off for PA on this Mac. Until you allow them, reminders only show up here while PA is open.',
  none: native ? '' : 'Reminders show up here while PA is open. The Mac app can also remind you while it is closed.',
}[notices.value ?? 'none']));
const test = () => native!.add({ key: 'test', at: Date.now(), title: 'This is how PA reminds you', text: 'Click it to open your day.', path: '/planner/today' });
const times = computed(() => [...new Set([...Array.from({ length: 15 }, (_, i) => 300 + i * 30), ...(settings.value.task_reminder ? [toMinutes(settings.value.task_reminder)] : [])])].sort((a, b) => a - b).map((m) => ({ label: `At ${clock(m)}`, value: toClock(m) })));
const ahead = [{ label: 'Do not remind me', value: 'none' }, { label: 'On the day', value: '0' }, { label: 'The day before', value: '1' }, ...[2, 3, 5].map((n) => ({ label: `${n} days before`, value: String(n) })), { label: 'A week before', value: '7' }];
</script>
<template>
  <section class="panel flex flex-col gap-4 p-5">
    <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div class="min-w-0 flex-1 basis-72"><h2 class="text-lg-semibold">Reminders</h2><p class="mt-1 text-p-base text-ink-gray-6" aria-live="polite">{{ says }}</p></div>
      <template v-if="native">
        <Button v-if="notices === 'ask'" variant="solid" label="Turn on" :loading="asking" @click="native.allow()" />
        <Button v-else-if="notices === 'off'" label="Open System Settings" @click="native.openSettings()" />
        <Button v-else-if="notices === 'on'" label="Send a test" @click="test" />
      </template>
    </div>
    <div class="grid gap-4 sm:grid-cols-2">
      <Select label="Tasks that have a day but no time" :model-value="settings.task_reminder ?? 'none'" :options="[{ label: 'Do not remind me', value: 'none' }, ...times]" @update:model-value="(v) => emit('save', { task_reminder: v === 'none' ? null : String(v) })" />
      <Select v-if="others.length" :label="others.map((o) => o.days).join(' and ')" :description="settings.app_reminder ? 'And once more on the day itself, if it is still open' : undefined" :model-value="String(settings.app_reminder ?? 'none')" :options="ahead" @update:model-value="(v) => emit('save', { app_reminder: v === 'none' ? null : Number(v) })" />
    </div>
  </section>
</template>
