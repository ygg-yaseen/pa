import { base } from './basics.js';

/*
 * What the server says when something changed, here or elsewhere: { meta, events, habits, notes, google } with true for what changed. See live.py.
 * However many listen, a window keeps one line open.
 */
const listeners = new Set();
let stream, again, missed = false;
const tell = (news) => listeners.forEach((fn) => fn(news));
function open() {
  const s = stream = new EventSource(`/api${base}/stream`);
  s.onmessage = ({ data }) => tell(JSON.parse(data));
  s.onopen = () => { if (missed) { missed = false; tell({ meta: true, events: true, habits: true, notes: true, google: true }); } };
  // A browser only tries again by itself as long as it gets no answer at all.
  s.onerror = () => { missed = true; if (s.readyState === EventSource.CLOSED) again = setTimeout(open, 3000); };
}
/** Gives back how to stop. */
export function onNews(fn) {
  listeners.add(fn);
  if (listeners.size === 1) open();
  return () => { if (listeners.delete(fn) && !listeners.size) { clearTimeout(again); stream?.close(); missed = false; } };
}
