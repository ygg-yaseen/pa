import { ref, watch } from 'vue';

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
let onSignedOut = () => {};
export const whenSignedOut = (fn) => { onSignedOut = fn; };

async function send(method, path, body) {
  const file = body instanceof Blob;
  const r = await fetch(`/api${path}`, {
    method,
    headers: { 'x-pa': '1', ...(body === undefined ? {} : { 'content-type': file ? 'application/octet-stream' : 'application/json' }) },
    body: body === undefined ? undefined : file ? body : JSON.stringify(body),
  }).catch(() => { throw new ApiError(0, 'Cannot reach PA. Is the server running?'); });
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && data?.error?.match(/sign in/i)) onSignedOut();
    throw new ApiError(r.status, data?.error ?? 'Something went wrong');
  }
  return data;
}
export const get = (p) => send('GET', p);
export const post = (p, b = {}) => send('POST', p, b);
export const patch = (p, b) => send('PATCH', p, b);
export const put = (p, b) => send('PUT', p, b);
export const del = (p) => send('DELETE', p);

/** Loads a path and keeps showing the previous data while the next loads. */
export function useGet(path) {
  const data = ref(null);
  const error = ref('');
  const loading = ref(true);
  let turn = 0;
  async function reload() {
    const mine = ++turn;
    loading.value = true;
    try {
      const d = await get(path());
      if (mine === turn) { data.value = d; error.value = ''; }
    } catch (e) {
      if (mine === turn) error.value = e.message;
    } finally { if (mine === turn) loading.value = false; }
  }
  watch(path, reload, { immediate: true });
  return { data, error, loading, reload };
}
