<script setup lang="ts">
import { DatePicker, Select, TextInput } from 'frappe-ui';
import { computed, ref } from 'vue';
import { dateOf, say, weekday, ymd } from './dates.ts';
import { settings } from './meta.ts';
import { describe, formatRule, isLastOfKind, newRule, nth, parseRule, placeInMonth, presets, type Rule, weekdays, withoutEnd } from './repeat.ts';

/** How something repeats: the usual choices, or any mix of days. `start` is its first day. */
const props = defineProps<{ start: number; label?: string }>();
const rule = defineModel<string | null>({ required: true });
const own = ref(false); // the detailed choices are open

const parsed = computed<Rule | null>(() => (rule.value === null ? null : parseRule(rule.value)));
const usual = computed(() => presets(props.start));
const plain = computed(() => (rule.value === null ? '' : withoutEnd(rule.value)));
const known = computed(() => usual.value.some((p) => withoutEnd(p.rule) === plain.value));
const options = computed(() => [
  { label: 'Does not repeat', value: 'none' }, ...usual.value.map((p) => ({ label: p.label, value: withoutEnd(p.rule) })),
  ...(rule.value !== null && !known.value ? [{ label: describe(plain.value, props.start), value: plain.value }] : []),
  { label: 'Custom…', value: 'own' },
]);
const chosen = computed(() => (rule.value === null ? 'none' : plain.value));
function choose(v: string) {
  own.value = v === 'own' && (rule.value === null || parsed.value !== null);
  if (v === 'none') { rule.value = null; return; }
  const end = { count: parsed.value?.count ?? null, until: parsed.value?.until ?? null };
  if (v === 'own') { if (!parsed.value) rule.value = formatRule({ ...newRule('WEEKLY'), byDay: [{ nth: 0, day: weekday(props.start) }] }); return; }
  rule.value = formatRule({ ...parseRule(v)!, ...end });
}
const change = (o: Partial<Rule>) => { rule.value = formatRule({ ...parsed.value!, ...o }); };

const unit = computed({
  get: () => parsed.value?.freq ?? 'WEEKLY',
  set: (freq) => { rule.value = formatRule({ ...newRule(freq), interval: parsed.value!.interval, count: parsed.value!.count, until: parsed.value!.until, byDay: freq === 'WEEKLY' ? [{ nth: 0, day: weekday(props.start) }] : [], byMonthDay: freq === 'MONTHLY' ? [ymd(props.start).d] : [] }); },
});
const units = computed(() => (['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const).map((value, i) => ({ value, label: ['day', 'week', 'month', 'year'][i] + (parsed.value?.interval === 1 ? '' : 's') })));
const every = computed({ get: () => String(parsed.value?.interval ?? 1), set: (v) => { const n = Math.round(Number(v)); if (n >= 1 && n <= 999) change({ interval: n }); } });
const week = computed(() => [0, 1, 2, 3, 4, 5, 6].map((i) => (i + settings.value.week_start) % 7));
const days = computed(() => new Set((parsed.value?.byDay.length ? parsed.value.byDay.map((d) => d.day) : [weekday(props.start)])));
function toggle(d: number) {
  const next = new Set(days.value);
  if (!next.delete(d)) next.add(d);
  if (next.size) change({ byDay: [...next].sort((a, b) => a - b).map((day) => ({ nth: 0, day })) });
}
const monthly = computed(() => {
  const { y, m, d } = ymd(props.start), day = weekday(props.start), place = placeInMonth(props.start), last = d === new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return [
    { label: `on the ${nth(d)}`, value: `${d}`, set: { byMonthDay: [d], byDay: [], bySetPos: [] } },
    ...(last ? [{ label: 'on the last day', value: '-1', set: { byMonthDay: [-1], byDay: [], bySetPos: [] } }] : []),
    ...(place.nth > 0 ? [{ label: `on the ${['', 'first', 'second', 'third', 'fourth'][place.nth]} ${weekdays[day]}`, value: `${place.nth}x${day}`, set: { byMonthDay: [], byDay: [place], bySetPos: [] } }] : []),
    ...(isLastOfKind(props.start) ? [{ label: `on the last ${weekdays[day]}`, value: `-1x${day}`, set: { byMonthDay: [], byDay: [{ nth: -1, day }], bySetPos: [] } }] : []),
  ];
});
const monthlyNow = computed(() => { const r = parsed.value; return r?.byDay.length === 1 ? `${r.byDay[0].nth}x${r.byDay[0].day}` : String(r?.byMonthDay[0] ?? ymd(props.start).d); });

const ends = computed({
  get: () => (parsed.value?.count ? 'after' : parsed.value?.until ? 'on' : 'never'),
  set: (v) => change(v === 'after' ? { count: 10, until: null } : v === 'on' ? { count: null, until: dateOf(props.start + (parsed.value!.freq === 'DAILY' ? 30 : parsed.value!.freq === 'WEEKLY' ? 91 : 365)).replaceAll('-', '') } : { count: null, until: null }),
});
const until = computed({ get: () => (parsed.value?.until ? parsed.value.until.replace(/^(\d{4})(\d\d)(\d\d).*/, '$1-$2-$3') : ''), set: (v) => { if (v) change({ until: v.replaceAll('-', ''), count: null }); } });
const times = computed({ get: () => String(parsed.value?.count ?? 10), set: (v) => { const n = Math.round(Number(v)); if (n >= 1 && n <= 999) change({ count: n, until: null }); } });
</script>
<template>
  <div class="flex flex-col gap-2">
    <Select :label="label ?? 'Repeat'" :model-value="own && parsed ? 'own' : chosen" :options="options" @update:model-value="(v) => choose(String(v))" />
    <div v-if="parsed" class="flex flex-col gap-3 rounded-4 bg-surface-gray-1 p-3">
      <template v-if="own">
        <div class="flex flex-wrap items-center gap-2 text-base text-ink-gray-7">
          Every <TextInput v-model="every" type="number" min="1" max="999" class="w-16" aria-label="How many" /><Select v-model="unit" class="w-28" :options="units" aria-label="Unit" />
          <Select v-if="unit === 'MONTHLY'" class="min-w-44" :model-value="monthlyNow" :options="monthly.map(({ label: l, value: v }) => ({ label: l, value: v }))" aria-label="Day of the month" @update:model-value="(v) => change(monthly.find((m) => m.value === v)!.set)" />
          <span v-if="unit === 'YEARLY'">on {{ say(start, { day: 'numeric', month: 'long' }) }}</span>
        </div>
        <div v-if="unit === 'WEEKLY'" class="flex gap-1.5" role="group" aria-label="Days of the week">
          <button v-for="d in week" :key="d" type="button" :aria-pressed="days.has(d)" :aria-label="weekdays[d]" class="grid size-8 place-items-center rounded-full text-sm-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3" :class="days.has(d) ? 'bg-surface-gray-10 text-ink-base' : 'bg-surface-gray-3 text-ink-gray-7 hover:bg-surface-gray-4'" @click="toggle(d)">{{ weekdays[d][0] }}</button>
        </div>
      </template>
      <div class="flex flex-wrap items-center gap-2 text-base text-ink-gray-7">
        Ends <Select v-model="ends" class="w-28" :options="[{ label: 'Never', value: 'never' }, { label: 'On a day', value: 'on' }, { label: 'After', value: 'after' }]" aria-label="Ends" />
        <DatePicker v-if="ends === 'on'" v-model="until" class="w-40" format="D MMM YYYY" :clearable="false" :min="dateOf(start)" aria-label="Last day" />
        <template v-if="ends === 'after'"><TextInput v-model="times" type="number" min="1" max="999" class="w-20" aria-label="Number of times" /> times</template>
      </div>
    </div>
  </div>
</template>
