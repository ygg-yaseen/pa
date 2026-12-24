<script setup lang="ts">
import { Button, DesktopShell, ErrorMessage, FrappeUIProvider, MobileNav, MobileNavItem, MobileShell, Sidebar, SidebarCollapseToggle, SidebarHeader, SidebarItem, SidebarSection, toast } from 'frappe-ui';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { isActive, screens } from './apps/registry.ts';
import Auth from './pages/Auth.vue';
import { signOut } from './router.ts';
import { currentApp, isMobile, loadError, loadMe, me, openApps, slim } from './session.ts';

const route = useRoute();
const router = useRouter();

/** Only the app in use shows its pages, until somebody folds or unfolds one. That choice is kept. */
const folds = ref<Record<string, boolean>>(JSON.parse(localStorage.getItem('pa-folds') ?? '{}'));
const isFolded = (id: string) => !slim.value && (folds.value[id] ?? currentApp.value?.id !== id);
function fold(id: string, v: boolean) { folds.value = { ...folds.value, [id]: v }; localStorage.setItem('pa-folds', JSON.stringify(folds.value)); }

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
            <template v-if="currentApp">
              <MobileNavItem v-for="n in screens[currentApp.id].nav.filter((x) => x.mobile)" :key="n.route" :label="n.label" :icon="n.icon" :route="n.route" :active="isActive(n, route.path)" />
              <MobileNavItem label="More" icon="lucide-menu" route="/more" :active="!screens[currentApp.id].nav.some((n) => n.mobile && isActive(n, route.path))" />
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
          <Sidebar v-model:collapsed="slim">
            <SidebarHeader title="PA" :subtitle="me.database" logo="/icon.svg" :menu-items="menu" />
            <div class="flex flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-2 pt-1">
              <SidebarSection v-for="a in openApps" :key="a.id" :label="a.name" :collapsible="openApps.length > 1" :collapsed="openApps.length > 1 && isFolded(a.id)" @update:collapsed="(v) => fold(a.id, Boolean(v))">
                <SidebarItem v-for="n in screens[a.id].nav" :key="n.route" :label="n.label" :icon="n.icon" :route="n.route" :active="isActive(n, route.path)" />
              </SidebarSection>
              <!-- Room for the app in use, such as the planner's small month. -->
              <div v-show="!slim" id="app-side" class="mt-6 empty:hidden" />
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
      <component :is="screens[a.id].background" v-for="a in openApps.filter((x) => screens[x.id].background)" :key="a.id" />
    </template>
  </FrappeUIProvider>
</template>
