import { toast } from 'frappe-ui';
import { defineComponent, h, onUnmounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { get } from '../../api.ts';
import { native, type Notice, notices } from '../../native.ts';
import { onNews } from './live.ts';
import { base } from './types.ts';

const MINUTE = 60_000, zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Runs on every page of PA. Hands the next reminders to macOS, or shows them here when their time comes. */
export default defineComponent({
  name: 'Reminding',
  setup() {
    const router = useRouter();
    let list: Notice[] = [], given = '', shown = Date.now(), next: ReturnType<typeof setTimeout> | undefined, soon: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      const found = await get<(Omit<Notice, 'at'> & { at: string })[]>(`${base}/reminders?zone=${encodeURIComponent(zone)}`).catch(() => null);
      if (!found) return;
      const mac = notices.value === 'on' ? native : null;
      if (!mac) wait(); // whatever was due while this loaded
      list = found.map((r) => ({ ...r, at: Date.parse(r.at) }));
      const now = JSON.stringify(list);
      if (!mac) wait(); else if (now !== given) mac.remind(list).then(() => { given = now; }, () => {});
    }

    /** Text goes in as text, whatever somebody called their event. */
    const show = (r: Notice) => toast(h('span', r.title), {
      id: r.key, description: h('span', r.text), icon: h('span', { class: 'lucide-bell' }), duration: 10 * MINUTE,
      action: r.call ? { label: 'Join', onClick: () => { window.open(r.call, '_blank', 'noreferrer'); } } : { label: 'Open', onClick: () => { void router.push(r.path); } },
    });
    /** A computer that slept wakes up late, so it looks at least once a minute. */
    function wait() {
      clearTimeout(next);
      const now = Date.now(), due = list.filter((r) => r.at > shown && r.at <= now);
      due.forEach(show);
      shown = now;
      list = list.filter((r) => r.at > now);
      next = setTimeout(wait, Math.min(MINUTE, (list[0]?.at ?? Infinity) - now));
    }

    const later = () => { clearTimeout(soon); soon = setTimeout(load, 700); };
    const stop = onNews((news) => { if (news.meta || news.events || news.habits) later(); });
    const hourly = setInterval(load, 60 * MINUTE);
    watch(notices, () => { clearTimeout(next); given = ''; later(); });
    void load();
    onUnmounted(() => {
      stop(); clearTimeout(soon); clearTimeout(next); clearInterval(hourly);
      native?.forget(); // signed out, or the planner was turned off
    });
    return () => null;
  },
});
