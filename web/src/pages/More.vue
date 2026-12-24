<script setup lang="ts">
import { SidebarItem, SidebarLabel, toast } from 'frappe-ui';
import { computed } from 'vue';
import { screens } from '../apps/registry.ts';
import AppHeader from '../components/AppHeader.vue';
import { signOut } from '../router.ts';
import { me } from '../session.ts';

/** The first app's main screens are already in the bar below. */
const groups = computed(() => (me.value?.apps.filter((a) => a.enabled && screens[a.id]) ?? []).map((a, i) => ({ name: a.name, nav: screens[a.id].nav.filter((n) => i > 0 || !n.mobile) })).filter((g) => g.nav.length));
const leave = () => signOut().catch((e) => toast.error(e.message));
</script>
<template>
  <AppHeader title="More" />
  <div class="page !gap-1 [&_[data-slot=sidebar-item]]:h-11">
    <template v-for="g in groups" :key="g.name"><SidebarLabel>{{ g.name }}</SidebarLabel><SidebarItem v-for="n in g.nav" :key="n.route" :label="n.label" :icon="n.icon" :route="n.route" /></template>
    <SidebarLabel>PA</SidebarLabel>
    <SidebarItem label="App Store" icon="lucide-layout-grid" route="/store" />
    <SidebarItem label="Settings" icon="lucide-settings" route="/settings" />
    <SidebarItem v-if="me?.signIn" label="Sign out" icon="lucide-log-out" @click="leave" />
  </div>
</template>
