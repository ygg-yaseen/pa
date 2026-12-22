import { toast } from 'frappe-ui';
import { patch } from '../../api.ts';
import { base } from './types.ts';

export async function markUnpaid(id: number, done: () => unknown) {
  try { await patch(`${base}/statements/${id}`, { paid_on: null }); toast.success('Marked as not paid'); await done(); } catch (e) { toast.error((e as Error).message); }
}
