<script setup lang="ts">
import { Button, Dropdown } from 'frappe-ui';
import { computed } from 'vue';
import { dayOf, localDay, spanOf, whenText, zone } from './dates.ts';
import { settle } from './google.ts';
import GuestList from './GuestList.vue';
import { calendarOf, hexOf } from './meta.ts';
import { describe } from './repeat.ts';
import { reminderText } from './reminders.ts';
import type { Item } from './types.ts';
import { detail, editing, removeEvent } from './ui.ts';

const props = defineProps<{ item: Item }>();
const calendar = computed(() => calendarOf(props.item.calendar_id));
const locked = computed(() => !calendar.value?.writable);
const google = computed(() => props.item.google);
/** Somebody else's event */
const host = computed(() => { const h = google.value?.locked ? google.value.guests?.find((g) => g.host) : undefined; return h && !h.me ? h.name : ''; });
const reminders = computed(() => (props.item.reminders ?? (props.item.all_day ? [] : calendar.value?.reminders ?? [])).map((m) => reminderText(m, props.item.all_day)).join(', '));
const seriesDay = computed(() => { const o = props.item.origin; return !o ? 0 : o.length === 10 ? dayOf(o) : localDay(new Date(o)); });
/** Addresses in the text become links; everything else stays plain text. */
const parts = (text: string) => text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g).map((s, i) => ({ s, link: i % 2 === 1 }));
const close = () => { detail.value = null; };
function edit() { const item = props.item; close(); editing.value = { item }; }
function copy() {
  const { all_day, start, end, title, notes, location, calendar_id, color, busy, reminders: own } = props.item;
  close();
  editing.value = { start: { when: { all_day, start, end, time_zone: zone }, title, notes, location, calendar_id: locked.value ? undefined : calendar_id, color, busy, reminders: own } };
}
async function remove() { const item = props.item; close(); await removeEvent(item); }
function settled(how: 'retry' | 'revert') { const { event } = props.item; close(); void settle(event, how); }
const isPast = computed(() => spanOf(props.item).last < localDay(new Date()));
</script>
<template>
  <article class="flex w-full flex-col gap-3 p-4 sm:w-80" :aria-label="item.title || 'Event'">
    <header class="flex items-start gap-3">
      <span class="mt-1 h-4 w-1 shrink-0 rounded-full" :style="{ background: hexOf(item) }" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <h2 class="break-words text-lg-semibold text-ink-gray-9">{{ item.title || '(No title)' }}</h2>
        <p v-for="line in whenText(item, { weekday: 'long', month: 'long', ...(isPast ? { year: 'numeric' } : {}) }).split(' · ')" :key="line" class="text-p-base text-ink-gray-7">{{ line }}</p>
        <p v-if="item.rule" class="mt-0.5 text-p-sm text-ink-gray-5">{{ describe(item.rule, seriesDay) }}</p>
      </div>
      <Button variant="ghost" icon="lucide-x" label="Close" class="-mr-1.5 -mt-1" @click="close" />
    </header>
    <div v-if="item.refused" class="flex gap-2.5 rounded-4 bg-surface-amber-2 p-2.5 text-p-sm text-ink-gray-8">
      <span class="lucide-triangle-alert mt-0.5 size-4 shrink-0 text-ink-amber-6" aria-hidden="true" />
      <div class="min-w-0"><p>Google did not take your last change. {{ item.refused }}</p><p class="mt-1 flex gap-3"><button type="button" class="underline" @click="settled('retry')">Try again</button><button type="button" class="underline" @click="settled('revert')">Use Google’s version</button></p></div>
    </div>
    <dl class="flex flex-col gap-2 text-p-sm text-ink-gray-7">
      <div v-if="item.location" class="flex gap-2.5">
        <dt><span class="lucide-map-pin mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">Place</span></dt>
        <dd class="min-w-0 break-words"><template v-for="(p, n) in parts(item.location)" :key="n"><a v-if="p.link" :href="p.s" target="_blank" rel="noreferrer" class="text-ink-blue-7 underline">{{ p.s }}</a><template v-else>{{ p.s }}</template></template></dd>
      </div>
      <div v-if="item.notes" class="flex gap-2.5">
        <dt><span class="lucide-align-left mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">Notes</span></dt>
        <dd class="max-h-40 min-w-0 overflow-y-auto whitespace-pre-wrap break-words"><template v-for="(p, n) in parts(item.notes)" :key="n"><a v-if="p.link" :href="p.s" target="_blank" rel="noreferrer" class="text-ink-blue-7 underline">{{ p.s }}</a><template v-else>{{ p.s }}</template></template></dd>
      </div>
      <GuestList v-if="google?.guests?.length" :guests="google.guests" />
      <div v-if="reminders" class="flex gap-2.5"><dt><span class="lucide-bell mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">Reminders</span></dt><dd>{{ reminders }}</dd></div>
      <div class="flex gap-2.5"><dt><span class="lucide-calendar mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">Calendar</span></dt><dd class="min-w-0"><p class="truncate">{{ calendar?.name }}<span v-if="locked" class="text-ink-gray-5"> · can only be read</span><span v-else-if="host" class="text-ink-gray-5"> · from {{ host }}</span></p><a v-if="google?.link" :href="google.link" target="_blank" rel="noreferrer" class="mt-0.5 inline-flex items-center gap-1 text-ink-gray-5 underline hover:text-ink-gray-8">Open in Google Calendar</a></dd></div>
    </dl>
    <footer class="flex items-center gap-2">
      <Button v-if="google?.call && !isPast" variant="solid" icon-left="lucide-video" label="Join" :href="google.call" />
      <template v-if="!locked"><Button icon-left="lucide-pencil" label="Edit" @click="edit" /><Button icon-left="lucide-trash-2" label="Delete" @click="remove" /></template>
      <span class="flex-1" />
      <Dropdown :options="[{ label: 'Duplicate', icon: 'lucide-copy', onClick: copy }]" align="end"><Button variant="ghost" icon="lucide-ellipsis" label="More" /></Dropdown>
    </footer>
  </article>
</template>
