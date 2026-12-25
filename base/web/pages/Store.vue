<script setup>
import { Badge, Button, dialog, Switch, toast } from 'frappe-ui';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { post } from '../api.js';
import AppHeader from '../components/AppHeader.vue';
import { screens } from '../modules.js';
import { loadMe, me } from '../session.js';

const router = useRouter();
const busy = ref('');
const ready = computed(() => me.value?.apps.filter((a) => a.available) ?? []);
const soon = computed(() => me.value?.apps.filter((a) => !a.available) ?? []);
/** What works between apps, or between an app and something outside. It turns on by itself with what it connects. */
const connections = computed(() => me.value?.connections ?? []);
async function enable(a) {
  busy.value = a.id;
  try { await post(`/apps/${a.id}/enable`); await loadMe(); toast.success(`${a.name} is on`); await router.push(`/${a.id}`); }
  catch (e) { toast.error(e.message); } finally { busy.value = ''; }
}
const disable = (a) => dialog.confirm({
  title: `Turn off ${a.name}?`, message: 'It leaves your menu. Its data is kept and comes back when you turn it on again.', confirmLabel: 'Turn off',
  onConfirm: async () => { await post(`/apps/${a.id}/disable`); await loadMe(); },
});
async function connect(c, on) {
  busy.value = c.id;
  try { await post(`/apps/${c.id}/${on ? 'enable' : 'disable'}`); await loadMe(); } catch (e) { toast.error(e.message); } finally { busy.value = ''; }
}
/** "Works once Planner and Credit Card are on" */
function wanted(c) {
  const off = me.value.apps.filter((a) => c.connects.includes(a.id) && !a.enabled).map((a) => a.name);
  return `Works once ${off.join(' and ')} ${off.length > 1 ? 'are' : 'is'} on`;
}
</script>

<template>
  <AppHeader title="App Store" />
  <div class="page">
    <p class="text-p-base text-ink-gray-6">Turn on the apps you want. Each keeps its records in your database.</p>
    <article v-for="a in ready" :key="a.id" class="panel flex flex-col gap-4 p-5 sm:flex-row">
      <img v-if="screens[a.id]?.logo" :src="screens[a.id].logo" alt="" class="size-14 shrink-0" />
      <span v-else class="grid size-14 shrink-0 place-items-center rounded-5 bg-surface-gray-10 text-ink-base"><span :class="[screens[a.id]?.icon, 'size-6']" aria-hidden="true" /></span>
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
    <template v-if="connections.length">
      <div class="mt-2"><h2 class="text-lg-semibold">Connections</h2><p class="mt-1 text-p-base text-ink-gray-6">They let your apps work together, and turn on by themselves with the apps they connect.</p></div>
      <ul class="panel divide-y divide-outline-gray-1 px-5">
        <li v-for="c in connections" :key="c.id" class="flex items-start gap-4 py-4">
          <span class="grid size-9 shrink-0 place-items-center rounded-4 bg-surface-gray-2"><span :class="[screens[c.id]?.icon ?? 'lucide-link', 'size-5 text-ink-gray-6']" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1">
            <h3 class="text-base-medium">{{ c.name }}</h3>
            <p class="mt-0.5 text-p-sm text-ink-gray-6">{{ c.tagline }}<template v-if="!c.ready">. {{ wanted(c) }}.</template></p>
          </div>
          <Switch class="mt-1" :model-value="c.enabled" :disabled="!c.ready || Boolean(busy)" :aria-label="c.name" @update:model-value="(on) => connect(c, on)" />
        </li>
      </ul>
    </template>
    <h2 class="mt-2 text-lg-semibold">Coming later</h2>
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <article v-for="a in soon" :key="a.id" class="panel flex gap-3 p-4">
        <span class="grid size-9 shrink-0 place-items-center rounded-4 bg-surface-gray-2"><span :class="[screens[a.id]?.icon, 'size-5 text-ink-gray-6']" aria-hidden="true" /></span>
        <div><h3 class="text-base-medium">{{ a.name }}</h3><p class="mt-0.5 text-p-sm text-ink-gray-6">{{ a.tagline }}</p></div>
      </article>
    </div>
  </div>
</template>
