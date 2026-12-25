import { toast } from 'frappe-ui';
import { patch } from '#base/api.js';
import { base } from './basics.js';

export async function markUnpaid(id, done) {
  try { await patch(`${base}/statements/${id}`, { paid_on: null }); toast.success('Marked as not paid'); await done(); } catch (e) { toast.error(e.message); }
}
