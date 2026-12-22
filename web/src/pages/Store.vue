<script setup lang="ts">
import { Badge, Button, dialog, toast } from 'frappe-ui';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { post } from '../api.ts';
import { screens, soonIcons } from '../apps/registry.ts';
import AppHeader from '../components/AppHeader.vue';
import { type AppInfo, loadMe, me } from '../session.ts';

const router = useRouter();
const busy = ref('');
const ready = computed(() => me.value?.apps.filter((a) => a.available) ?? []);
const soon = computed(() => me.value?.apps.filter((a) => !a.available) ?? []);
async function enable(a: AppInfo) {
  busy.value = a.id;
  try { await post(`/apps/${a.id}/enable`); await loadMe(); toast.success(`${a.name} is on`); await router.push(`/${a.id}`); }
  catch (e) { toast.error((e as Error).message); } finally { busy.value = ''; }
}
const disable = (a: AppInfo) => dialog.confirm({
  title: `Turn off ${a.name}?`, message: 'It leaves your menu. Its data is kept and comes back when you turn it on again.', confirmLabel: 'Turn off',
  onConfirm: async () => { await post(`/apps/${a.id}/disable`); await loadMe(); },
});
</script>

<template>
  <AppHeader title="App Store" />
  <div class="page">
    <p class="text-p-base text-ink-gray-6">Turn on the apps you want. Each keeps its records in your database.</p>
    <article v-for="a in ready" :key="a.id" class="panel flex flex-col gap-4 p-5 sm:flex-row">
      <span class="grid size-12 shrink-0 place-items-center rounded-5 bg-surface-gray-10 text-ink-base"><span :class="[screens[a.id]?.icon ?? 'lucide-box', 'size-6']" aria-hidden="true" /></span>
      <div class="flex-1">
        <div class="flex items-center gap-2"><h2 class="text-xl-semibold">{{ a.name }}</h2><Badge v-if="a.enabled" theme="green" label="On" /></div>
        <p class="mt-1 text-p-base text-ink-gray-6">{{ a.tagline }}</p>
        <ul class="mt-3 grid gap-1.5 text-base text-ink-gray-7"><li v-for="f in a.features" :key="f" class="flex items-center gap-2"><span class="lucide-check size-4 text-ink-green-6" aria-hidden="true" />{{ f }}</li></ul>
      </div>
      <div class="flex gap-2 self-start">
        <template v-if="a.enabled"><Button label="Turn off" @click="disable(a)" /><Button variant="solid" label="Open" :route="`/${a.id}`" /></template>
        <Button v-else variant="solid" :label="a.hasData ? 'Turn on again' : 'Enable'" :loading="busy === a.id" @click="enable(a)" />
      </div>
    </article>
    <h2 class="mt-2 text-lg-semibold">Coming later</h2>
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <article v-for="a in soon" :key="a.id" class="panel flex gap-3 p-4">
        <span class="grid size-9 shrink-0 place-items-center rounded-4 bg-surface-gray-2"><span :class="[soonIcons[a.id] ?? 'lucide-box', 'size-5 text-ink-gray-6']" aria-hidden="true" /></span>
        <div><h3 class="text-base-medium">{{ a.name }}</h3><p class="mt-0.5 text-p-sm text-ink-gray-6">{{ a.tagline }}</p></div>
      </article>
    </div>
  </div>
</template>
