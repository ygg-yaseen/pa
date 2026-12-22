<script setup lang="ts">
import { Button, type ColorScheme, dialog, ErrorMessage, Password, TabButtons, toast, useColorScheme } from 'frappe-ui';
import { reactive, ref } from 'vue';
import { post } from '../api.ts';
import AppHeader from '../components/AppHeader.vue';
import { signOut } from '../router.ts';
import { me } from '../session.ts';

const { colorScheme, setColorScheme } = useColorScheme();
const form = reactive({ current: '', next: '', again: '' });
const error = ref('');
const busy = ref(false);
async function change() {
  error.value = '';
  if (form.next !== form.again) { error.value = 'The two new passwords are different'; return; }
  busy.value = true;
  try {
    await post('/password', { current: form.current, next: form.next });
    Object.assign(form, { current: '', next: '', again: '' });
    toast.success('Password changed. Other devices were signed out.');
  } catch (e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
const leave = () => signOut().catch((e) => toast.error(e.message));
const signOutAll = () => dialog.danger({
  title: 'Sign out everywhere?', message: 'Every browser signed in to this database, including this one, is signed out.', confirmLabel: 'Sign out everywhere',
  onConfirm: () => signOut('/logout-all'),
});
</script>

<template>
  <AppHeader title="Settings" />
  <div class="page !max-w-2xl divide-y divide-outline-gray-1 [&>section]:pt-5">
    <section class="grid gap-3 !pt-0"><h2 class="text-lg-semibold">Account</h2>
      <dl class="grid grid-cols-2 gap-3 text-base"><div><dt class="text-sm text-ink-gray-5">Database</dt><dd class="mt-1 text-base-medium">{{ me?.database }}</dd></div><div><dt class="text-sm text-ink-gray-5">Login</dt><dd class="mt-1 text-base-medium">{{ me?.login }}</dd></div></dl></section>
    <section class="flex items-center justify-between gap-3"><h2 class="text-lg-semibold">Appearance</h2>
      <TabButtons :model-value="colorScheme" :options="[{ label: 'System', value: 'system' }, { label: 'Light', value: 'light' }, { label: 'Dark', value: 'dark' }]" @update:model-value="(v) => setColorScheme(v as ColorScheme)" /></section>
    <section><h2 class="text-lg-semibold">Change password</h2>
      <form class="mt-3 grid max-w-sm gap-4" @submit.prevent="change">
        <input type="text" name="username" autocomplete="username" :value="me?.login" readonly hidden />
        <Password v-model="form.current" label="Current password" autocomplete="current-password" required />
        <Password v-model="form.next" label="New password" description="At least 10 characters" autocomplete="new-password" required />
        <Password v-model="form.again" label="Repeat new password" autocomplete="new-password" required />
        <ErrorMessage :message="error" />
        <div><Button variant="solid" type="submit" label="Change password" :loading="busy" /></div>
      </form></section>
    <section class="flex flex-wrap items-center justify-between gap-3"><div><h2 class="text-lg-semibold">Sessions</h2><p class="mt-1 text-p-base text-ink-gray-6">You are signed out after 12 hours without use.</p></div>
      <div class="flex gap-2"><Button label="Sign out everywhere" @click="signOutAll" /><Button label="Sign out" @click="leave" /></div></section>
  </div>
</template>
