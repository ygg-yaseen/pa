import { toast } from 'frappe-ui';
import { computed, ref } from 'vue';

/* What PA can ask of the Mac app around it (mac/Notices.swift). A browser has none of this. */

const bridge = window.webkit?.messageHandlers?.pa;

/** Whether macOS shows notifications of PA. ask: nobody has said yet. null: this is not the Mac app, or not known yet. */
export const notices = ref(null);
/** macOS is asking the person right now. */
export const asking = ref(false);
/** They were on before. macOS can forget what was allowed when PA is updated. */
export const forgotten = computed(() => notices.value === 'ask' && localStorage.getItem('pa-notices') === 'on');

async function tell(what, list) {
  const state = await bridge.postMessage({ do: what, ...(list ? { list: JSON.stringify(list) } : {}) });
  if (state !== 'on' && state !== 'off' && state !== 'ask') return;
  if (state !== 'ask') localStorage.setItem('pa-notices', state);
  notices.value = state;
}
const say = (e) => { toast.error(e.message); };
export const native = bridge ? {
  look: () => tell('look').catch(() => {}),
  allow: () => { asking.value = true; void tell('allow').catch(say).finally(() => { asking.value = false; }); },
  openSettings: () => { void tell('settings').catch(say); },
  /** One more, whatever is on the list. */
  add: (notice) => { void tell('add', [notice]).catch(say); },
  /** These and no others from now on. macOS keeps them, also when PA is closed. */
  remind: (list) => tell('remind', list),
  /** Takes back what is still to come, and what macOS has shown. */
  forget: () => { void tell('forget').catch(() => {}); },
} : null;
if (native) { void native.look(); window.addEventListener('focus', native.look); }
