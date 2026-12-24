import { ref, watchEffect } from 'vue';
import { type ApiError, get, whenSignedOut } from './api.ts';

export type AppInfo = { id: string; name: string; tagline: string; features: string[]; available: boolean; enabled: boolean; hasData: boolean };
/** signIn: whether this database asks for a sign-in, or opens by itself on this computer. */
export type Me = { database: string; login: string; signIn: boolean; apps: AppInfo[] };

/** undefined: not known yet; null: signed out. */
export const me = ref<Me | null>();
export const loadError = ref('');

export async function loadMe() {
  try { me.value = await get<Me>('/me'); loadError.value = ''; }
  catch (e) { if ((e as ApiError).status === 401) me.value = null; else loadError.value = (e as Error).message; }
}
whenSignedOut(() => { me.value = null; });
export const isOn = (id: string) => Boolean(me.value?.apps.find((a) => a.id === id)?.enabled);

function below(width: number) {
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
