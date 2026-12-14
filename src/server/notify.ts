/** Notifications shown under the bell in the header. */
import { db, now } from './db';

export function notifyStmt(cid: number, text: string, link = '') {
  return db().prepare('INSERT INTO notifications (cid, text, link, created_at) VALUES (?, ?, ?, ?)').bind(cid, text.slice(0, 500), link, now());
}
export async function notify(rows: { cid: number; text: string; link?: string }[]) {
  if (rows.length) await db().batch(rows.map((r) => notifyStmt(r.cid, r.text, r.link ?? '')));
}

const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const W = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
/** "THU 17 DEC 2026 1800–2000Z" */
export function when(start: number, end: number) {
  const d = new Date(start * 1000);
  const hm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16).replace(':', '');
  return `${W[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')} ${M[d.getUTCMonth()]} ${d.getUTCFullYear()} ${hm(start)}–${hm(end)}Z`;
}
