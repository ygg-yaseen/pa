import { toast } from 'frappe-ui';
import { computed, onUnmounted, ref } from 'vue';
import { get, post } from '#base/api.js';
import { plural } from '#base/format.js';
import { bump } from '#modules/planner/web/meta.js';

export const base = '/apps/planner-google';

/**
 * How PA and Google Calendar are getting on. Keeper.js keeps it current.
 * { client, connected, email, synced_at, problem, message, doing, waiting, refused }
 * client: the key, once there is one. doing: what is going on right now. waiting: how many changes are still to be sent.
 * problem: offline, signed_out, no_key, api_off, busy, refused or trouble. refused: the changes Google did not take, [{ event, title, message }]
 */
export const google = ref(null);
let turn = 0;
export async function reloadGoogle() {
  const mine = ++turn, status = await get(`${base}/status`).catch(() => null);
  if (status && mine === turn) google.value = status;
}
/** `quick`: only looks for news, as PA does every minute by itself. */
export const syncNow = async (quick = false) => { google.value = await post(`${base}/sync`, { quick }); };

/** A change that Google did not take: try it again, or forget it and show the event as Google has it. */
export async function settle(event, how) {
  try { await post(`${base}/${how}`, { event }); } catch (e) { toast.error(e.message); }
  bump(); await reloadGoogle();
}

/** In a few words. `fine`: nobody has to know. `you`: it goes on once somebody has done something. */
export const googleState = computed(() => {
  const g = google.value;
  if (!g?.connected) return null;
  const waiting = plural(g.waiting, 'change');
  if (g.problem === 'signed_out') return { text: 'Sign in to Google again', icon: 'lucide-triangle-alert', you: true };
  if (g.problem === 'no_key') return { text: 'Google needs a new key', icon: 'lucide-triangle-alert', you: true };
  if (g.problem === 'api_off') return { text: 'One step is missing at Google', icon: 'lucide-triangle-alert', you: true };
  if (g.doing) return { text: g.doing, icon: 'lucide-refresh-cw', busy: true, fine: true };
  if (g.problem) return { text: g.waiting ? `${waiting} waiting for Google` : 'Google cannot be reached', icon: 'lucide-cloud-off' };
  if (g.refused.length) return { text: `Google did not take ${plural(g.refused.length, 'change')}`, icon: 'lucide-triangle-alert', you: true };
  if (g.waiting) return { text: `${waiting} on the way to Google`, icon: 'lucide-refresh-cw', busy: true, fine: true };
  return { text: 'In step with Google', icon: 'lucide-circle-check', fine: true };
});

/** Nothing goes on before somebody has done something at Google. */
export const stuck = computed(() => ['signed_out', 'no_key', 'api_off'].includes(google.value?.problem ?? ''));

/** The address of Google's sign-in page. It works once and for a quarter of an hour, so a fresh one is always at hand. */
export function useSignIn() {
  const url = ref(''), error = ref('');
  const renew = async () => { try { url.value = (await post(`${base}/sign-in`)).url; error.value = ''; } catch (e) { error.value = e.message; } };
  void renew();
  const timer = setInterval(renew, 10 * 60_000);
  window.addEventListener('focus', renew);
  onUnmounted(() => { clearInterval(timer); window.removeEventListener('focus', renew); });
  return { url, error };
}
