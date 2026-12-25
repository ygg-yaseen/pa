<script setup>
import { SidebarItem, SidebarLabel, toast } from 'frappe-ui';
import { computed } from 'vue';
import AppHeader from '../components/AppHeader.vue';
import { screens } from '../modules.js';
import { signOut } from '../router.js';
import { currentApp, me, openApps } from '../session.js';

/** The main screens of the app in use are already in the bar below. */
const groups = computed(() => openApps.value.map((a) => ({ name: a.name, menu: screens[a.id].menu.filter((n) => a !== currentApp.value || !n.mobile) })).filter((g) => g.menu.length));
const leave = () => signOut().catch((e) => toast.error(e.message));
</script>
<template>
  <AppHeader title="More" />
  <div class="page !gap-1 [&_[data-slot=sidebar-item]]:h-11">
    <template v-for="g in groups" :key="g.name"><SidebarLabel>{{ g.name }}</SidebarLabel><SidebarItem v-for="n in g.menu" :key="n.route" :label="n.label" :icon="n.icon" :route="n.route" /></template>
    <SidebarLabel>PA</SidebarLabel>
    <SidebarItem label="App Store" icon="lucide-layout-grid" route="/store" />
    <SidebarItem label="Settings" icon="lucide-settings" route="/settings" />
    <SidebarItem v-if="me?.signIn" label="Sign out" icon="lucide-log-out" @click="leave" />
  </div>
</template>
