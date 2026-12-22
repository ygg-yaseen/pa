<script setup lang="ts">
import { Button, ErrorMessage, Password, TextInput } from 'frappe-ui';
import { onMounted, reactive, ref } from 'vue';
import { get, post } from '../api.ts';
import { vFocus } from '../focus.ts';
import DatabaseManager from './DatabaseManager.vue';

const emit = defineEmits<{ done: [] }>();
const status = ref<{ ready: boolean; hasDatabases: boolean }>();
const managing = ref(false);
const master = ref('');
const again = ref('');
const error = ref('');
const busy = ref(false);
const form = reactive({ database: localStorage.getItem('pa-db') ?? '', login: '', password: '' });

const load = () => get<{ ready: boolean; hasDatabases: boolean }>('/status').then((s) => { status.value = s; error.value = ''; }, (e) => { error.value = e.message; });
onMounted(load);

async function run(fn: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try { await fn(); } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
const setup = () => run(async () => {
  if (master.value !== again.value) throw new Error('The two passwords are different');
  await post('/setup', { master: master.value });
  await load(); managing.value = true;
});
const login = () => run(async () => {
  await post('/login', form);
  localStorage.setItem('pa-db', form.database.trim().toLowerCase());
  emit('done');
});
function back() { managing.value = false; master.value = ''; form.database = localStorage.getItem('pa-db') ?? ''; void load(); }
</script>

<template>
  <main class="grid min-h-screen place-content-center justify-items-center gap-6 bg-surface-gray-1 px-4 py-8">
    <img src="/icon.svg" alt="PA" class="size-12" />
    <section class="w-[calc(100vw-2rem)] max-w-sm rounded-6 border border-outline-gray-1 bg-surface-elevation-2 p-6 shadow-sm">
      <div v-if="!status" class="grid gap-3"><ErrorMessage :message="error" /><Button v-if="error" label="Try again" @click="load" /></div>

      <form v-else-if="!status.ready" v-focus class="flex flex-col gap-4" @submit.prevent="setup">
        <div><h1 class="text-2xl-semibold">Set a master password</h1>
          <p class="mt-1 text-p-base text-ink-gray-6">It protects the database manager, where databases are created and deleted. Your everyday sign-in is separate.</p></div>
        <Password v-model="master" label="Master password" description="At least 10 characters" autocomplete="new-password" required />
        <Password v-model="again" label="Repeat it" autocomplete="new-password" required />
        <ErrorMessage :message="error" />
        <Button variant="solid" size="md" type="submit" label="Continue" :loading="busy" />
      </form>

      <DatabaseManager v-else-if="managing" v-model:master="master" @back="back" @done="emit('done')" />

      <div v-else-if="!status.hasDatabases" class="flex flex-col gap-4">
        <div><h1 class="text-2xl-semibold">Create your database</h1><p class="mt-1 text-p-base text-ink-gray-6">Each database belongs to one person and opens with one login.</p></div>
        <Button variant="solid" size="md" label="Open database manager" @click="managing = true" />
      </div>

      <form v-else v-focus class="flex flex-col gap-4" @submit.prevent="login">
        <h1 class="text-2xl-semibold">Sign in to PA</h1>
        <TextInput v-model="form.database" label="Database" autocapitalize="none" autocomplete="organization" spellcheck="false" required />
        <TextInput v-model="form.login" label="Login" autocapitalize="none" autocomplete="username" spellcheck="false" required />
        <Password v-model="form.password" label="Password" autocomplete="current-password" required />
        <ErrorMessage :message="error" />
        <Button variant="solid" size="md" type="submit" label="Sign in" :loading="busy" />
      </form>
    </section>
    <Button v-if="status?.hasDatabases && status.ready && !managing" variant="ghost" icon-left="lucide-database" label="Manage databases" @click="managing = true; error = ''" />
  </main>
</template>
