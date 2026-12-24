<script setup lang="ts">
import { computed, ref } from 'vue';
import { plural } from '../../format.ts';
import type { Answer, Guest } from './types.ts';

/** Who was invited, and who is coming. One row of the list on an event's card. */
const props = defineProps<{ guests: Guest[] }>();
const FEW = 4;
const all = ref(props.guests.length <= FEW + 1);
const answers: Record<Answer, { icon: string; tone: string; said: string }> = {
  accepted: { icon: 'lucide-check', tone: 'text-ink-green-6', said: 'coming' }, tentative: { icon: 'lucide-circle-question-mark', tone: 'text-ink-gray-5', said: 'maybe' },
  declined: { icon: 'lucide-x', tone: 'text-ink-red-6', said: 'not coming' }, needsAction: { icon: 'lucide-clock-3', tone: 'text-ink-gray-5', said: 'no answer yet' },
};
const list = computed(() => [...props.guests].sort((a, b) => Number(b.me ?? 0) - Number(a.me ?? 0) || Number(b.host ?? 0) - Number(a.host ?? 0)));
const sum = computed(() => (Object.keys(answers) as Answer[]).map((k) => [props.guests.filter((g) => g.answer === k).length, answers[k].said] as const).filter(([n]) => n).map(([n, said]) => `${n} ${said}`).join(', '));
</script>
<template>
  <div class="flex gap-2.5">
    <dt><span class="lucide-users mt-0.5 block size-4 text-ink-gray-5" /><span class="sr-only">Guests</span></dt>
    <dd class="min-w-0 flex-1">
      <p>{{ plural(guests.length, 'guest') }}<span class="text-ink-gray-5"> · {{ sum }}</span></p>
      <ul class="mt-1 flex max-h-36 flex-col gap-0.5 overflow-y-auto">
        <li v-for="g in all ? list : list.slice(0, FEW)" :key="g.email" class="flex items-center gap-1.5" :title="g.email"><span :class="[answers[g.answer].icon, answers[g.answer].tone, 'size-3.5 shrink-0']" role="img" :aria-label="answers[g.answer].said" /><span class="truncate">{{ g.me ? 'You' : g.name }}</span><span v-if="g.host" class="shrink-0 text-ink-gray-5">made it</span></li>
      </ul>
      <button v-if="!all" type="button" class="mt-0.5 text-ink-gray-5 underline hover:text-ink-gray-8" @click="all = true">Show all</button>
    </dd>
  </div>
</template>
