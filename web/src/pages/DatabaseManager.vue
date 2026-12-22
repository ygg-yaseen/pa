<script setup lang="ts">
import { Button, ErrorMessage, Password, TextInput, toast } from 'frappe-ui';
import { onMounted, reactive, ref } from 'vue';
import { post } from '../api.ts';
import FormDialog from '../components/FormDialog.vue';
import { vFocus } from '../focus.ts';
import { day } from '../format.ts';

type Db = { name: string; login: string; created_at: string; size: number };
const master = defineModel<string>('master', { required: true });
const emit = defineEmits<{ back: []; done: [] }>();
const list = ref<Db[]>();
const creating = ref(false);
const removing = ref<Db>();
const error = ref('');
const busy = ref(false);
const form = reactive({ name: '', login: '', password: '', again: '' });
const gone = reactive({ name: '', password: '' });

async function load() { list.value = await post<Db[]>('/databases/list', { master: master.value }); creating.value = !list.value.length; }
async function run(fn: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try { await fn(); } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
onMounted(() => { if (master.value) void run(load); });
const create = () => run(async () => {
  if (form.password !== form.again) throw new Error('The two passwords are different');
  const name = form.name.trim().toLowerCase();
  await post('/databases', { master: master.value, name, login: form.login, password: form.password });
  localStorage.setItem('pa-db', name);
  emit('done');
});
async function remove() {
  if (gone.name !== removing.value!.name) throw new Error('The name does not match');
  await post('/databases/delete', { master: master.value, name: gone.name, password: gone.password });
  if (localStorage.getItem('pa-db') === gone.name) localStorage.removeItem('pa-db');
  toast.success('Database deleted');
  await load();
}
</script>

<template>
  <form v-if="!list" v-focus class="flex flex-col gap-4" @submit.prevent="run(load)">
    <h1 class="text-2xl-semibold">Database manager</h1>
    <Password v-model="master" label="Master password" autocomplete="off" required />
    <ErrorMessage :message="error" />
    <div class="grid grid-cols-2 gap-2"><Button size="md" label="Back" @click="emit('back')" /><Button variant="solid" size="md" type="submit" label="Open" :loading="busy" /></div>
  </form>

  <form v-else-if="creating" v-focus class="flex flex-col gap-4" @submit.prevent="create">
    <h1 class="text-2xl-semibold">New database</h1>
    <TextInput v-model="form.name" label="Database name" description="Small letters, numbers and _" pattern="[A-Za-z][A-Za-z0-9_]{1,29}" autocapitalize="none" autocomplete="off" spellcheck="false" required />
    <TextInput v-model="form.login" label="Login" description="The only login that will open this database" autocapitalize="none" autocomplete="username" spellcheck="false" required />
    <Password v-model="form.password" label="Password" description="At least 10 characters, different from the master password" autocomplete="new-password" required />
    <Password v-model="form.again" label="Repeat password" autocomplete="new-password" required />
    <ErrorMessage :message="error" />
    <div class="grid grid-cols-2 gap-2"><Button size="md" label="Back" @click="error = ''; list.length ? (creating = false) : emit('back')" /><Button variant="solid" size="md" type="submit" label="Create" :loading="busy" /></div>
  </form>

  <div v-else class="flex flex-col gap-4">
    <h1 class="text-2xl-semibold">Databases</h1>
    <ul class="divide-y divide-outline-gray-1">
      <li v-for="d in list" :key="d.name" class="flex items-center gap-3 py-2.5">
        <span class="lucide-database size-4 text-ink-gray-5" aria-hidden="true" />
        <div class="min-w-0 flex-1"><p class="truncate text-base-medium">{{ d.name }}</p><p class="text-sm text-ink-gray-5">{{ d.login }} · {{ day(d.created_at.slice(0, 10)) }} · {{ (d.size / 1048576).toFixed(1) }} MB</p></div>
        <Button variant="ghost" icon="lucide-trash-2" :label="`Delete ${d.name}`" @click="gone.name = ''; gone.password = ''; removing = d" />
      </li>
    </ul>
    <ErrorMessage :message="error" />
    <div class="grid grid-cols-2 gap-2"><Button size="md" label="Back to sign in" @click="emit('back')" /><Button variant="solid" size="md" icon-left="lucide-plus" label="New database" @click="creating = true" /></div>
    <FormDialog v-if="removing" :title="`Delete ${removing.name}?`" submit="Delete for good" danger size="md" :run="remove" @close="removing = undefined">
      <p class="text-p-base text-ink-gray-7">Everything in it is erased and cannot be brought back.</p>
      <TextInput v-model="gone.name" :label="`Type ${removing.name} to confirm`" autofocus autocomplete="off" required />
      <Password v-model="gone.password" label="Password of this database" autocomplete="off" required />
    </FormDialog>
  </div>
</template>
