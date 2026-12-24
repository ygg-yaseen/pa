<script setup lang="ts">
import { Textarea } from 'frappe-ui';
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { get, put } from '../../api.ts';
import { dateOf } from './dates.ts';
import { onNews } from './live.ts';
import { base } from './types.ts';

/** The note of one day. It saves itself: shortly after the last letter, and when somebody leaves. */
const props = defineProps<{ day: number }>();
const path = `${base}/notes/${dateOf(props.day)}`, route = useRoute(), box = useTemplateRef('box');
const text = ref(''), saved = ref<string | null>(null), typed = ref(false), error = ref(''); // saved: as the server has it, null until that is known
let soon: ReturnType<typeof setTimeout> | undefined, turn = 0;
async function load() {
  const mine = ++turn, note = await get<{ text: string }>(path).catch(() => null);
  if (!note || mine !== turn || text.value !== (saved.value ?? '')) return;
  text.value = saved.value = note.text;
}
async function save() {
  clearTimeout(soon);
  const now = text.value;
  if (saved.value === null || now === saved.value) return;
  turn++;
  try { await put(path, { text: now }); saved.value = now; error.value = ''; } catch (e) { error.value = `Not saved: ${(e as Error).message}`; soon = setTimeout(save, 5000); }
}
watch(text, (now) => { if (now === saved.value) return; typed.value = true; clearTimeout(soon); soon = setTimeout(save, 500); });
const state = computed(() => error.value || (typed.value ? (text.value === saved.value ? 'Saved' : 'Saving…') : ''));
const stop = onNews((m) => { if (m.notes) void load(); });
onMounted(async () => {
  window.addEventListener('pagehide', save);
  await load();
  if (route.hash === '#note') bring(); // found by searching
});
/** Brings the note into view, again while the page above it is still filling up. */
function bring() {
  const el = box.value!, page = el.parentElement!, show = () => el.scrollIntoView({ block: 'center' });
  const grows = new ResizeObserver(show), done = () => { grows.disconnect(); clearTimeout(end); }, end = setTimeout(done, 1500);
  grows.observe(page);
  ['wheel', 'touchstart', 'keydown'].forEach((e) => window.addEventListener(e, done, { once: true, passive: true }));
}
onBeforeUnmount(() => { stop(); window.removeEventListener('pagehide', save); void save(); });
</script>
<template>
  <section ref="box" class="px-2">
    <header class="flex min-h-7 items-center gap-2 pb-1"><h2 id="pl-note" class="flex-1 text-base-semibold text-ink-gray-8">Notes</h2><span role="status" class="text-sm" :class="error ? 'text-ink-red-6' : 'text-ink-gray-5'">{{ state }}</span></header>
    <Textarea v-model="text" variant="outline" size="md" :rows="4" maxlength="50000" :disabled="saved === null" aria-labelledby="pl-note" placeholder="Thoughts, plans, how the day went" class="pl-note" @blur="save" />
  </section>
</template>
