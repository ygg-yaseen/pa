import { onUnmounted } from 'vue';
import { onNews } from '#modules/planner/web/live.js';
import { google, reloadGoogle, syncNow } from './google.js';

/** Shows nothing. Keeps the state of the connection current while the Planner is on the screen. */
export default {
  name: 'GoogleKeeper',
  setup() {
    void reloadGoogle();
    const stop = onNews((m) => { if (m.meta || m.google || google.value?.connected) void reloadGoogle(); });
    /** Whoever comes back to PA sees at once what is new in Google. */
    let looked = Date.now();
    function back() {
      if (!google.value?.connected || Date.now() - looked < 20_000) return;
      looked = Date.now();
      void syncNow(true).catch(() => {});
    }
    window.addEventListener('focus', back);
    onUnmounted(() => { stop(); window.removeEventListener('focus', back); google.value = null; });
    return () => null;
  },
};
