import { computed, ref, watch, watchEffect } from 'vue';
import { get, whenSignedOut } from './api.js';
import { screens } from './modules.js';

/**
 * Who is signed in, as GET /me tells: { database, login, signIn, apps, connections }. undefined: not known yet; null: signed out.
 * signIn: whether this database asks for a sign-in, or opens by itself on this computer.
 */
export const me = ref();
export const loadError = ref('');

export async function loadMe() {
  try { me.value = await get('/me'); loadError.value = ''; }
  catch (e) { if (e.status === 401) me.value = null; else loadError.value = e.message; }
}
whenSignedOut(() => { me.value = null; });
/** Whether a module is on: an app, or a connection between apps. */
export const isOn = (id) => Boolean(me.value && [...me.value.apps, ...me.value.connections].find((m) => m.id === id)?.enabled);

export const openApps = computed(() => me.value?.apps.filter((a) => a.enabled && screens[a.id]?.route) ?? []);
/** The app last used. PA opens with it, and its pages are the ones on show. */
export const usedApp = ref(localStorage.getItem('pa-app') ?? '');
watch(usedApp, (id) => localStorage.setItem('pa-app', id));
export const currentApp = computed(() => openApps.value.find((a) => a.id === usedApp.value) ?? openApps.value[0]);
/** The sidebar shows icons only. */
export const slim = ref(localStorage.getItem('pa-sidebar') === '1');
watch(slim, (v) => localStorage.setItem('pa-sidebar', v ? '1' : '0'));

function below(width) {
  const query = window.matchMedia(`(max-width: ${width - 1}px)`);
  const matches = ref(query.matches);
  query.addEventListener('change', (e) => { matches.value = e.matches; });
  return matches;
}
/** Phones get a bottom bar instead of the sidebar. */
export const isMobile = below(768);
/** Beside the sidebar, lists and filters only fit their wide layout from here (Tailwind's `lg`). */
export const isNarrow = below(1024);
watchEffect(() => { document.title = me.value ? `PA · ${me.value.database}` : 'PA'; });
