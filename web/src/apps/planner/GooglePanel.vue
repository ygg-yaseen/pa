<script setup lang="ts">
import { Alert, Badge, Button, Dropdown, toast } from 'frappe-ui';
import { computed, onUnmounted, ref } from 'vue';
import { plural } from '../../format.ts';
import { time } from './dates.ts';
import { google, googleState, reloadGoogle, settle, stuck, syncNow } from './google.ts';
import GoogleCalendars from './GoogleCalendars.vue';
import GoogleLeave from './GoogleLeave.vue';
import GoogleSignIn from './GoogleSignIn.vue';
import GoogleSteps from './GoogleSteps.vue';

const open = ref<'steps' | 'calendars' | 'leave' | null>(null);
const looking = ref(false);
async function look() {
  looking.value = true;
  try { await syncNow(); } catch (e) { toast.error((e as Error).message); } finally { looking.value = false; }
}
const help = computed(() => {
  const g = google.value;
  if (g?.problem === 'signed_out') return { theme: 'amber' as const, title: g.message ?? 'Google asks you to sign in again', description: 'Nothing is lost. What you change here goes to Google afterwards.' };
  if (g?.problem === 'no_key') return { theme: 'amber' as const, title: 'Google no longer knows the key you gave PA', description: 'Make a new one. Nothing is lost: what you change here goes to Google afterwards.' };
  if (g?.problem === 'api_off') return { theme: 'amber' as const, title: 'Google Calendar is not turned on for your key', description: 'Press Enable on Google’s page and wait a minute. Then try again here.' };
  if (g?.problem === 'offline') return { theme: 'gray' as const, title: 'No connection to Google', description: 'Your changes are safe here. PA sends them when the connection is back.' };
  if (g?.problem === 'busy') return { theme: 'gray' as const, title: 'Google asked PA to slow down', description: 'PA goes on by itself in a few minutes.' };
  return g?.problem ? { theme: 'red' as const, title: 'Something went wrong', description: `${g.message}. PA tries again by itself.` } : null;
});
const enable = computed(() => `https://console.cloud.google.com/apis/library/calendar-json.googleapis.com${google.value?.client?.project ? `?project=${encodeURIComponent(google.value.client.project)}` : ''}`);
const checked = computed(() => (google.value?.synced_at ? `Last checked at ${time(new Date(google.value.synced_at))}` : ''));
const timer = setInterval(reloadGoogle, 30_000);
onUnmounted(() => clearInterval(timer));
</script>
<template>
  <section class="panel flex flex-col gap-4 p-5">
    <template v-if="google?.connected">
      <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div class="min-w-0">
          <div class="flex items-center gap-2"><h2 class="text-lg-semibold">Google Calendar</h2><Badge v-if="!help" theme="green" label="Connected" /></div>
          <p class="mt-1 truncate text-p-base text-ink-gray-6">{{ google.email }}</p>
        </div>
        <div class="flex items-center gap-2">
          <template v-if="!stuck"><Button icon-left="lucide-refresh-cw" label="Sync now" :loading="looking" @click="look" /><Button label="Choose calendars" @click="open = 'calendars'" /></template>
          <Dropdown :options="[{ label: 'Disconnect', icon: 'lucide-unplug', onClick: () => { open = 'leave'; } }]" align="end"><Button variant="ghost" icon="lucide-ellipsis" label="More" /></Dropdown>
        </div>
      </div>
      <Alert v-if="help" :theme="help.theme" :title="help.title" :description="help.description">
        <template v-if="google.problem === 'signed_out'" #actions><GoogleSignIn /></template>
        <template v-else-if="google.problem === 'no_key' && open !== 'steps'" #actions><Button variant="solid" label="Make a new key" @click="open = 'steps'" /></template>
        <template v-else-if="google.problem === 'api_off'" #actions><Button variant="solid" icon-right="lucide-arrow-up-right" label="Open Google’s page" :href="enable" /><Button label="Try again" :loading="looking" @click="look" /></template>
      </Alert>
      <GoogleSteps v-if="google.problem === 'no_key' && open === 'steps'" renew />
      <p v-if="!help && googleState" role="status" class="flex items-center gap-2 text-p-base text-ink-gray-7"><span :class="[googleState.icon, 'size-4 shrink-0', googleState.busy ? 'animate-spin text-ink-gray-5' : googleState.you ? 'text-ink-amber-6' : 'text-ink-green-6']" aria-hidden="true" /><span>{{ googleState.text }}<span v-if="!googleState.busy && checked" class="text-ink-gray-5"> · {{ checked }}</span></span></p>
      <div v-if="google.refused.length" class="rounded-5 border border-outline-gray-1">
        <p class="border-b border-outline-gray-1 px-4 py-2.5 text-p-sm text-ink-gray-6">Google did not take {{ google.refused.length === 1 ? 'this change' : 'these changes' }}. PA shows your version, Google still has its own.</p>
        <ul class="divide-y divide-outline-gray-1">
          <li v-for="r in google.refused" :key="r.event" class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <div class="min-w-0 flex-1 basis-56"><p class="truncate text-base-medium">{{ r.title || '(No title)' }}</p><p class="mt-0.5 text-p-sm text-ink-gray-6">{{ r.message }}</p></div>
            <div class="flex gap-2"><Button label="Try again" @click="settle(r.event, 'retry')" /><Button variant="ghost" label="Use Google’s version" @click="settle(r.event, 'revert')" /></div>
          </li>
        </ul>
      </div>
    </template>
    <template v-else>
      <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div class="min-w-0 flex-1 basis-72"><h2 class="text-lg-semibold">Google Calendar</h2><p class="mt-1 text-p-base text-ink-gray-6">Your Google events show up in PA, and what you add or change here goes to Google. {{ open === 'steps' || google?.client ? 'Setting it up takes about five minutes, once.' : '' }}</p></div>
        <Button v-if="google && !google.client && open !== 'steps'" variant="solid" label="Connect" @click="open = 'steps'" />
      </div>
      <GoogleSteps v-if="google && (google.client || open === 'steps')" />
    </template>
    <GoogleCalendars v-if="open === 'calendars'" @close="open = null" />
    <GoogleLeave v-if="open === 'leave'" :waiting="google?.waiting ? plural(google.waiting, 'change') : ''" @close="open = null" />
  </section>
</template>
