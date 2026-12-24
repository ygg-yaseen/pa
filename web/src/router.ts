import { createRouter, createWebHistory } from 'vue-router';
import { post } from './api.ts';
import { screens } from './apps/registry.ts';
import { currentApp, isOn, loadMe, me, usedApp } from './session.ts';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/store', component: () => import('./pages/Store.vue') },
    { path: '/settings', component: () => import('./pages/Settings.vue') },
    { path: '/more', component: () => import('./pages/More.vue') },
    ...Object.values(screens).map((s) => s.routes),
    { path: '/:rest(.*)*', component: { render: () => null }, meta: { home: true } },
  ],
});
router.beforeEach(async (to) => {
  if (me.value === undefined) await loadMe();
  if (!me.value) return true; // the sign-in screen is shown instead of the page
  if (to.meta.home) return `/${currentApp.value?.id ?? 'store'}`;
  if (to.meta.app && !isOn(to.meta.app as string)) return '/store';
  return true;
});
router.afterEach((to) => { if (typeof to.meta.app === 'string') usedApp.value = to.meta.app; });
/** Somebody clicked a notification. */
window.addEventListener('pa-open', (e) => { void router.push((e as CustomEvent<string>).detail); });
/** After an update, a page that is still open asks for files that are gone. Loading the address afresh gets the new ones. */
router.onError((_error, to, from) => { if (from.matched.length) location.assign(to.fullPath); });

/** Leaves nothing of this person's behind in the address bar for whoever signs in next. */
export async function signOut(path = '/logout') {
  await post(path).catch((e) => { if (me.value) throw e; }); // already signed out is fine
  me.value = null;
  await router.replace('/');
}
