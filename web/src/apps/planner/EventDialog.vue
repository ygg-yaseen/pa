<script setup lang="ts">
import { DatePicker, Select, Switch, Textarea, TextInput, TimePicker } from 'frappe-ui';
import { computed, reactive, watch } from 'vue';
import { moveRule, parseRule, formatRule } from '../../../../shared/repeat.ts';
import FormDialog from '../../components/FormDialog.vue';
import CalendarSelect from './CalendarSelect.vue';
import { clockFormat, dateOf, dayOf, momentOn, spanOf, toClock, toMinutes, whenText, WHOLE_DAY, whole, zone } from './dates.ts';
import { calendarOf, settings } from './meta.ts';
import ReminderField from './ReminderField.vue';
import RepeatField from './RepeatField.vue';
import Swatches from './Swatches.vue';
import { eventColors, type Item, type When } from './types.ts';
import { addEvent, changeEvent, type EventBody, type Start } from './ui.ts';

const props = defineProps<{ item?: Item; start?: Start }>();
/** Somebody else's event: only what concerns nobody but you can be changed. */
const locked = Boolean(props.item?.google?.locked);
const guests = props.item?.google?.guests?.some((g) => !g.me) ?? false;
const emit = defineEmits<{ close: [] }>();
const from = props.item ?? { ...props.start!, ...props.start!.when };
const was = props.item ? { all_day: props.item.all_day, start: props.item.start, end: props.item.end } : null;
const span = spanOf(from as When);
const opening = from.all_day ? toMinutes(settings.value.day_start) : span.from;
const closing = from.all_day ? opening + settings.value.length : span.to;
const form = reactive({
  title: from.title ?? '', allDay: from.all_day,
  first: dateOf(span.day), last: dateOf(from.all_day ? span.last : span.day + Math.floor(closing / WHOLE_DAY)), from: toClock(opening), to: toClock(closing % WHOLE_DAY),
  rule: from.rule ?? null, calendar: from.calendar_id && calendarOf(from.calendar_id)?.writable ? from.calendar_id : settings.value.default_calendar,
  color: from.color ?? null, location: from.location ?? '', notes: from.notes ?? '', busy: from.busy ?? true, reminders: from.reminders ?? null,
});
const colors = computed(() => [{ value: null, hex: calendarOf(form.calendar ?? 0)?.color ?? '#8a8a8a', name: 'As the calendar' }, ...eventColors.map((c) => ({ value: c.id as number | null, hex: c.hex, name: c.name }))]);

/* The end follows the start, so an event keeps its length; choosing an end changes the length. */
const at = (date: string, time: string) => dayOf(date) * WHOLE_DAY + (form.allDay ? 0 : toMinutes(time));
let length = at(form.last, form.to) - at(form.first, form.from);
function putEnd() {
  if (!form.first || !form.from) return;
  const end = at(form.first, form.from) + Math.max(0, length);
  form.last = dateOf(Math.floor(end / WHOLE_DAY));
  if (!form.allDay) form.to = toClock(end % WHOLE_DAY);
}
watch(() => [form.first, form.from], putEnd, { flush: 'sync' });
watch(() => [form.last, form.to], ([last], [before]) => {
  if (!form.last || !form.to) return;
  let l = at(form.last, form.to) - at(form.first, form.from);
  if (l < 0 && last === before) { form.last = dateOf(dayOf(form.last) + 1); return; } // 10 pm to 1 am is the next day
  if (l < 0) { form.first = form.last; return; }
  if (l > WHOLE_DAY && !form.allDay && last === before && l - WHOLE_DAY > 0 && dayOf(form.last) - dayOf(form.first) === 1) { form.last = form.first; l -= WHOLE_DAY; }
  length = l;
}, { flush: 'sync' });
watch(() => form.allDay, () => { length = at(form.last, form.to) - at(form.first, form.from); if (length < 0) { length = settings.value.length; putEnd(); } });

/* "Every Friday" becomes "every Monday" when the day moves to a Monday. */
const day = computed(() => (form.first ? dayOf(form.first) : span.day));
const follow = (rule: string | null, a: number, b: number) => { const r = rule === null || a === b ? null : parseRule(rule); return r ? formatRule(moveRule(r, a, b)) : rule; };
watch(day, (b, a) => { form.rule = follow(form.rule, a, b); });

function when(): When {
  if (!form.first || !form.last) throw new Error('Choose a day');
  const [a, b] = [dayOf(form.first), dayOf(form.last)];
  if (b < a) throw new Error('The end must be after the start');
  if (form.allDay) return whole(a, b);
  if (!form.from || !form.to) throw new Error('Choose a time');
  const start = momentOn(a, toMinutes(form.from)), end = momentOn(b, toMinutes(form.to));
  if (end < start) throw new Error('The end must be after the start');
  return { all_day: false, start: start.toISOString(), end: end.toISOString(), time_zone: props.item && !props.item.all_day ? props.item.time_zone : zone };
}
async function run() {
  if (!form.calendar) throw new Error('Choose a calendar');
  const w = when();
  const body: EventBody = { calendar_id: form.calendar, title: form.title.trim(), notes: form.notes.trim() || null, location: form.location.trim() || null, when: w, rule: form.rule, color: form.color, busy: form.busy, reminders: form.reminders };
  const i = props.item;
  if (!i || !was) { await addEvent(body); return; }
  // Send only what is different, so that the rest of a series is left alone.
  const same: { [K in keyof EventBody]: boolean } = {
    calendar_id: body.calendar_id === i.calendar_id, title: body.title === i.title, notes: body.notes === i.notes, location: body.location === i.location, color: body.color === i.color, busy: body.busy === i.busy,
    when: w.all_day === was.all_day && w.start === was.start && w.end === was.end, rule: body.rule === follow(i.rule, span.day, day.value), reminders: JSON.stringify(body.reminders) === JSON.stringify(i.reminders),
  };
  const changed = Object.fromEntries(Object.entries(body).filter(([k]) => !same[k as keyof EventBody] && (!locked || ['color', 'reminders', 'busy'].includes(k))));
  if (Object.keys(changed).length && !(await changeEvent(i, changed))) return '';
}
</script>
<template>
  <FormDialog :title="item ? 'Edit event' : 'New event'" :submit="item ? 'Save' : 'Add'" :size="locked ? 'md' : '3xl'" :run="run" @close="emit('close')">
    <div v-if="locked"><p class="text-lg-semibold">{{ item!.title || '(No title)' }}</p><p class="text-p-base text-ink-gray-7">{{ whenText(item!) }}</p><p class="mt-3 text-p-base text-ink-gray-6">Somebody else made this event, so the rest of it can only be changed by them.</p></div>
    <TextInput v-else v-model="form.title" size="md" label="Title" :autofocus="!item" maxlength="500" placeholder="What is it?" />
    <div class="grid gap-x-6 gap-y-4" :class="!locked && 'sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]'">
      <div v-if="!locked" class="flex min-w-0 flex-col gap-4">
        <Switch v-model="form.allDay" label="All day" />
        <div class="grid grid-cols-2 gap-3">
          <DatePicker v-model="form.first" label="Starts" format="ddd, D MMM YYYY" :clearable="false" :week-start="settings.week_start ? 'monday' : 'sunday'" />
          <TimePicker v-if="!form.allDay" v-model="form.from" label="At" :interval="15" :format="clockFormat()" />
          <DatePicker v-model="form.last" label="Ends" format="ddd, D MMM YYYY" :clearable="false" :week-start="settings.week_start ? 'monday' : 'sunday'" />
          <TimePicker v-if="!form.allDay" v-model="form.to" label="At" :interval="15" :format="clockFormat()" />
        </div>
        <RepeatField v-model="form.rule" :start="day" />
        <TextInput v-model="form.location" label="Place" maxlength="1000" placeholder="Address, room or link"><template #prefix><span class="lucide-map-pin size-4 text-ink-gray-5" aria-hidden="true" /></template></TextInput>
        <Textarea v-model="form.notes" label="Notes" :rows="4" maxlength="8000" />
      </div>
      <div class="flex min-w-0 flex-col gap-4">
        <CalendarSelect v-if="!locked" v-model="form.calendar" label="Calendar" />
        <Swatches v-model="form.color" label="Colour" :options="colors" />
        <ReminderField v-model="form.reminders" :all-day="form.allDay" :standard="calendarOf(form.calendar ?? 0)?.reminders ?? []" />
        <Select :model-value="form.busy ? 'busy' : 'free'" label="Show me as" :options="[{ label: 'Busy', value: 'busy' }, { label: 'Free', value: 'free' }]" @update:model-value="(v) => { form.busy = v === 'busy'; }" />
      </div>
    </div>
    <p v-if="guests && !locked" class="flex items-start gap-2 text-p-sm text-ink-gray-6"><span class="lucide-users mt-0.5 size-4 shrink-0" aria-hidden="true" />This event has guests. Google does not send them a mail about changes made in PA.</p>
  </FormDialog>
</template>
