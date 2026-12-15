import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { body, handle, json, need } from '../../../server/http';
export const prerender = false;

/**
 * The staff to-do list, shared by all training staff.
 * GET: every item, and the staff (for "who does it").
 * POST { action: add | edit | toggle | delete | reorder | clear-done }.
 */
const staffOnly = (u: App.Locals['user']) => {
  const x = need(u);
  if (x.role !== 'staff') throw Object.assign(new Error('Only training staff can use the to-do list.'), { status: 403 });
  return x;
};
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

async function list() {
  const d = db();
  const [{ results: items }, { results: staff }] = await Promise.all([
    d
      .prepare(
        `SELECT t.id, t.text, t.assignee, t.due, t.position, t.done_at, t.created_at, t.updated_at,
           coalesce(nullif(a.name, ''), 'CID ' || t.assignee) AS assignee_name,
           CASE WHEN t.created_by = 0 THEN 'former staff member' ELSE coalesce(nullif(c.name, ''), 'CID ' || t.created_by) END AS created_name,
           CASE WHEN t.done_by = 0 THEN 'former staff member' ELSE coalesce(nullif(b.name, ''), 'CID ' || t.done_by) END AS done_name
         FROM staff_todos t LEFT JOIN users a ON a.cid = t.assignee LEFT JOIN users c ON c.cid = t.created_by LEFT JOIN users b ON b.cid = t.done_by
         ORDER BY t.done_at IS NOT NULL, CASE WHEN t.done_at IS NULL THEN t.position END, t.done_at DESC`,
      )
      .all(),
    d.prepare("SELECT cid, coalesce(nullif(name, ''), 'CID ' || cid) AS name FROM users WHERE role = 'staff' ORDER BY name").all(),
  ]);
  // A version stamp, so open pages only redraw when something changed.
  const v = items.reduce((m: number, i: any) => Math.max(m, i.updated_at), 0) + ':' + items.length;
  return { items, staff, v };
}

export const GET: APIRoute = ({ locals }) =>
  handle(async () => {
    staffOnly(locals.user);
    return json(await list());
  });

export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = staffOnly(locals.user);
    const b = await body<{ action: string; id?: number; text?: string; assignee?: number | null; due?: string | null; order?: number[] }>(request);
    const d = db();
    const t = now();
    const text = String(b.text ?? '').trim().slice(0, 1000);
    const assignee = b.assignee ? Number(b.assignee) : null;
    switch (b.action) {
      case 'add': {
        if (!text) throw new Error('Write what needs doing.');
        // A double click doesn't add the same item twice.
        const dup = await d.prepare('SELECT 1 FROM staff_todos WHERE text = ? AND created_by = ? AND created_at > ?').bind(text, u.cid, t - 30).first();
        if (!dup) {
          const top = await d.prepare('SELECT coalesce(min(position), 0) - 1 AS p FROM staff_todos WHERE done_at IS NULL').first<{ p: number }>();
          await d
            .prepare('INSERT INTO staff_todos (text, assignee, due, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(text, assignee, day(b.due), top!.p, u.cid, t, t)
            .run();
        }
        break;
      }
      case 'edit':
        if (!text) throw new Error('An item needs some text.');
        await d.prepare('UPDATE staff_todos SET text = ?, assignee = ?, due = ?, updated_at = ? WHERE id = ?').bind(text, assignee, day(b.due), t, Number(b.id)).run();
        break;
      case 'toggle':
        await d
          .prepare('UPDATE staff_todos SET done_at = CASE WHEN done_at IS NULL THEN ? END, done_by = CASE WHEN done_at IS NULL THEN ? END, updated_at = ? WHERE id = ?')
          .bind(t, u.cid, t, Number(b.id))
          .run();
        break;
      case 'delete':
        await d.prepare('DELETE FROM staff_todos WHERE id = ?').bind(Number(b.id)).run();
        await d.prepare("UPDATE staff_todos SET updated_at = ? WHERE id = (SELECT max(id) FROM staff_todos)").bind(t).run();
        break;
      case 'reorder':
        if (Array.isArray(b.order))
          await d.batch(b.order.slice(0, 500).map((id, k) => d.prepare('UPDATE staff_todos SET position = ?, updated_at = ? WHERE id = ?').bind(k, t, Number(id))));
        break;
      case 'clear-done':
        await d.prepare('DELETE FROM staff_todos WHERE done_at IS NOT NULL').run();
        break;
      default:
        throw new Error('Unknown action.');
    }
    return json(await list());
  });
