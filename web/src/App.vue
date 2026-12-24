<script setup lang="ts">
import { Button, DesktopShell, ErrorMessage, FrappeUIProvider, MobileNav, MobileNavItem, MobileShell, Sidebar, SidebarCollapseToggle, SidebarHeader, SidebarItem, SidebarLabel, toast } from 'frappe-ui';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { isActive, screens } from './apps/registry.ts';
import Auth from './pages/Auth.vue';
import { signOut } from './router.ts';
import { isMobile, loadError, loadMe, me } from './session.ts';

const route = useRoute();
const router = useRouter();
const collapsed = ref(localStorage.getItem('pa-sidebar') === '1');
watch(collapsed, (v) => localStorage.setItem('pa-sidebar', v ? '1' : '0'));

const on = computed(() => me.value?.apps.filter((a) => a.enabled && screens[a.id]) ?? []);
const current = computed(() => on.value.find((a) => a.id === route.meta.app) ?? on.value[0]);
const leave = () => signOut().catch((e) => toast.error(e.message));
const menu = computed(() => [
  { label: 'App Store', icon: 'lucide-layout-grid', onClick: () => router.push('/store') },
  { label: 'Settings', icon: 'lucide-settings', onClick: () => router.push('/settings') },
  ...(me.value?.signIn ? [{ label: 'Sign out', icon: 'lucide-log-out', onClick: leave }] : []),
]);
/** Opens the page the address asks for, or the first app. `force` because the address has not changed. */
async function signedIn() { await loadMe(); await router.replace({ path: route.path, query: route.query, force: true }); }
</script>

<template>
  <FrappeUIProvider>
    <div v-if="loadError" class="grid min-h-screen place-content-center justify-items-center gap-3">
      <ErrorMessage :message="loadError" /><Button label="Try again" @click="signedIn" />
    </div>
    <Auth v-else-if="me === null" @done="signedIn" />
    <template v-else-if="me">
      <MobileShell v-if="isMobile">
        <RouterView />
        <template #nav>
          <MobileNav>
            <template v-if="current">
              <MobileNavItem v-for="n in screens[current.id].nav.filter((x) => x.mobile)" :key="n.route" :label="n.label" :icon="n.icon" :route="n.route" :active="isActive(n, route.path)" />
              <MobileNavItem label="More" icon="lucide-menu" route="/more" :active="!screens[current.id].nav.some((n) => n.mobile && isActive(n, route.path))" />
            </template>
            <template v-else>
              <MobileNavItem label="App Store" icon="lucide-layout-grid" route="/store" :active="route.path === '/store'" />
              <MobileNavItem label="Settings" icon="lucide-settings" route="/settings" :active="route.path === '/settings'" />
            </template>
          </MobileNav>
        </template>
      </MobileShell>
      <DesktopShell v-else class="!h-dvh">
        <template #sidebar>
          <Sidebar v-model:collapsed="collapsed">
            <SidebarHeader title="PA" :subtitle="me.database" logo="/icon.svg" :menu-items="menu" />
            <div class="flex flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-2 pt-1">
              <template v-for="a in on" :key="a.id">
                <SidebarLabel divider>{{ a.name }}</SidebarLabel>
                <SidebarItem v-for="n in screens[a.id].nav" :key="n.route" :label="n.label" :icon="n.icon" :route="n.route" :active="isActive(n, route.path)" />
              </template>
            </div>
            <div class="flex flex-col gap-0.5 p-2">
              <SidebarItem label="App Store" icon="lucide-layout-grid" route="/store" />
              <SidebarItem label="Settings" icon="lucide-settings" route="/settings" />
              <SidebarCollapseToggle />
            </div>
          </Sidebar>
        </template>
        <RouterView />
      </DesktopShell>
    </template>
  </FrappeUIProvider>
</template>
