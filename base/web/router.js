import { createRouter, createWebHistory } from 'vue-router';
import { post } from './api.js';
import { screens } from './modules.js';
import { currentApp, isOn, loadMe, me, usedApp } from './session.js';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/store', component: () => import('./pages/Store.vue') },
    { path: '/settings', component: () => import('./pages/Settings.vue') },
    { path: '/more', component: () => import('./pages/More.vue') },
    ...Object.values(screens).flatMap((s) => s.route ?? []),
    { path: '/:rest(.*)*', component: { render: () => null }, meta: { home: true } },
  ],
});
router.beforeEach(async (to) => {
  if (me.value === undefined) await loadMe();
  if (!me.value) return true; // the sign-in screen is shown instead of the page
  if (to.meta.home) return `/${currentApp.value?.id ?? 'store'}`;
  if (to.meta.app && !isOn(to.meta.app)) return '/store';
  return true;
});
router.afterEach((to) => { if (to.meta.app) usedApp.value = to.meta.app; });
let wanted = '';
/** Opens what a reminder is about. A form that is open would be gone with its app, so that one is finished first. */
export async function openPage(path) {
  wanted = path;
  const { app } = router.resolve(path).meta, away = () => app !== router.currentRoute.value.meta.app;
  while (away() && document.querySelector('[role=dialog] form')) await new Promise((r) => setTimeout(r, 300));
  if (wanted === path) await router.push(path);
}
/** Somebody clicked a notification. */
window.addEventListener('pa-open', (e) => { void openPage(e.detail); });
/** After an update, a page that is still open asks for files that are gone. Loading the address afresh gets the new ones. */
router.onError((_error, to, from) => { if (from.matched.length) location.assign(to.fullPath); });

/** Leaves nothing of this person's behind in the address bar for whoever signs in next. */
export async function signOut(path = '/logout') {
  await post(path).catch((e) => { if (me.value) throw e; }); // already signed out is fine
  me.value = null;
  await router.replace('/');
}
