<script setup lang="ts">
import { Button, ErrorMessage } from 'frappe-ui';
import { computed, ref } from 'vue';
import { put } from '../../api.ts';
import { google } from './google.ts';
import GoogleSignIn from './GoogleSignIn.vue';
import { base, type GoogleStatus } from './types.ts';

/** The way to Google Calendar, one step after the other. Google wants everybody who runs an app of their own to make a key for it first. `renew`: the key PA has is of no use any more. */
const props = defineProps<{ renew?: boolean }>();
const over = ref(false), busy = ref(false), again = ref(props.renew), error = ref('');
async function take(file?: File | null) {
  over.value = false;
  if (!file) return;
  busy.value = true; error.value = '';
  try {
    const key = await file.text().then(JSON.parse).catch(() => null);
    google.value = await put<GoogleStatus>(`${base}/google/client`, key);
    again.value = false;
  } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
function picked(e: Event) { const i = e.target as HTMLInputElement; void take(i.files?.[0]); i.value = ''; }
const has = computed(() => Boolean(google.value?.client) && !again.value);
const project = computed(() => google.value?.client?.project);
const library = computed(() => (project.value ? `https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=${encodeURIComponent(project.value)}` : 'https://console.cloud.google.com/flows/enableapi?apiid=calendar-json.googleapis.com'));
const number = 'grid size-6 shrink-0 place-items-center rounded-full text-sm-medium';
</script>
<template>
  <ol class="flex flex-col gap-5 [&_strong]:text-base-medium [&_strong]:text-ink-gray-8">
    <li class="flex gap-3" :class="has && 'opacity-60'">
      <span :class="[number, has ? 'bg-surface-green-2 text-ink-green-7' : 'bg-surface-gray-10 text-ink-base']"><span v-if="has" class="lucide-check size-3.5" aria-label="Done" /><template v-else>1</template></span>
      <div class="min-w-0 flex-1 pt-0.5">
        <h3 class="text-base-medium">Make your own key at Google</h3>
        <template v-if="!has">
          <p class="mt-1 text-p-base text-ink-gray-6">Open Google’s page with the account whose calendar you want. It is free, and the key only works for your account.</p>
          <ul class="mt-2 flex list-disc flex-col gap-1 ps-4 text-p-base text-ink-gray-6">
            <li>If Google asks for a project, create one. Any name will do.</li>
            <li>As application type choose <strong>Desktop app</strong>.</li>
            <li>Agree to Google’s terms and press <strong>Continue</strong>.</li>
            <li>Press <strong>Download JSON</strong>. Google offers this file only once.</li>
          </ul>
          <Button class="mt-3" icon-right="lucide-arrow-up-right" label="Open Google’s page" href="https://console.cloud.google.com/auth/overview/personal" />
        </template>
      </div>
    </li>
    <li class="flex gap-3" :class="has && 'opacity-60'">
      <span :class="[number, has ? 'bg-surface-green-2 text-ink-green-7' : 'bg-surface-gray-10 text-ink-base']"><span v-if="has" class="lucide-check size-3.5" aria-label="Done" /><template v-else>2</template></span>
      <div class="min-w-0 flex-1 pt-0.5">
        <h3 class="text-base-medium">Give PA the file</h3>
        <p v-if="has" class="mt-1 text-p-base text-ink-gray-6">PA keeps the key sealed on this computer. You can delete the downloaded file. <button type="button" class="underline hover:text-ink-gray-8" @click="again = true">Use another file</button></p>
        <template v-else>
          <label class="relative mt-2 flex cursor-pointer items-center gap-3 rounded-5 border border-dashed border-outline-gray-3 px-4 py-4 hover:bg-surface-gray-1 focus-within:focus-ring" :class="over && 'bg-surface-gray-2'" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="take($event.dataTransfer?.files[0])">
            <span class="lucide-file-key size-6 shrink-0 text-ink-gray-5" aria-hidden="true" />
            <span class="min-w-0"><span class="block text-base-medium">{{ busy ? 'Reading…' : 'Choose the file, or drop it here' }}</span><span class="mt-0.5 block text-p-sm text-ink-gray-5">Its name begins with “client_secret”</span></span>
            <input type="file" accept=".json,application/json" class="absolute inset-0 cursor-pointer opacity-0" aria-label="The file from Google" @change="picked" />
          </label>
          <ErrorMessage class="mt-2" :message="error" />
        </template>
      </div>
    </li>
    <li class="flex gap-3" :class="!has && 'opacity-50'">
      <span :class="[number, has ? 'bg-surface-gray-10 text-ink-base' : 'bg-surface-gray-3 text-ink-gray-6']">3</span>
      <div class="min-w-0 flex-1 pt-0.5">
        <h3 class="text-base-medium">Turn on Google Calendar for the key</h3>
        <template v-if="has"><p class="mt-1 text-p-base text-ink-gray-6">Press <strong>Enable</strong> on the next page, then come back.</p><Button class="mt-3" icon-right="lucide-arrow-up-right" label="Open the page" :href="library" /></template>
      </div>
    </li>
    <li class="flex gap-3" :class="!has && 'opacity-50'">
      <span :class="[number, has ? 'bg-surface-gray-10 text-ink-base' : 'bg-surface-gray-3 text-ink-gray-6']">4</span>
      <div class="min-w-0 flex-1 pt-0.5">
        <h3 class="text-base-medium">Sign in</h3>
        <template v-if="has"><p class="mt-1 text-p-base text-ink-gray-6">Google asks whether PA may see your calendars and change your events. If it shows boxes, tick them all.</p><GoogleSignIn class="mt-3" /></template>
      </div>
    </li>
  </ol>
</template>
