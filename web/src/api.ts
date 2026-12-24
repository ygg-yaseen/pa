import { ref, type Ref, watch } from 'vue';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
let onSignedOut = () => {};
export const whenSignedOut = (fn: () => void) => { onSignedOut = fn; };

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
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
  return data as T;
}
export const get = <T>(p: string) => send<T>('GET', p);
export const post = <T = unknown>(p: string, b: unknown = {}) => send<T>('POST', p, b);
export const patch = <T = unknown>(p: string, b: unknown) => send<T>('PATCH', p, b);
export const put = <T = unknown>(p: string, b: unknown) => send<T>('PUT', p, b);
export const del = <T = unknown>(p: string) => send<T>('DELETE', p);

/** Loads a path and keeps showing the previous data while the next loads. */
export function useGet<T>(path: () => string) {
  const data = ref(null) as Ref<T | null>;
  const error = ref('');
  const loading = ref(true);
  let turn = 0;
  async function reload() {
    const mine = ++turn;
    loading.value = true;
    try {
      const d = await get<T>(path());
      if (mine === turn) { data.value = d; error.value = ''; }
    } catch (e) {
      if (mine === turn) error.value = (e as Error).message;
    } finally { if (mine === turn) loading.value = false; }
  }
  watch(path, reload, { immediate: true });
  return { data, error, loading, reload };
}
