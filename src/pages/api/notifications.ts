import type { APIRoute } from 'astro';
import { db, now } from '../../server/db';
import { handle, json, need } from '../../server/http';
export const prerender = false;

/** The bell: latest notifications and how many are unread. ?count=1 returns only the number. */
export const GET: APIRoute = ({ url, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const unread = (await db().prepare('SELECT count(*) n FROM notifications WHERE cid = ? AND read_at IS NULL').bind(u.cid).first<{ n: number }>())?.n ?? 0;
    if (url.searchParams.has('count')) return json({ unread });
    const { results } = await db()
      .prepare('SELECT id, text, link, created_at, read_at IS NOT NULL AS read FROM notifications WHERE cid = ? ORDER BY created_at DESC, id DESC LIMIT 30')
      .bind(u.cid)
      .all<{ id: number; text: string; link: string; created_at: number; read: number }>();
    return json({ unread, items: results.map((r) => ({ ...r, read: Boolean(r.read) })) });
  });

/** Mark everything as read (when the bell is opened). Old read ones are cleaned up after 60 days. */
export const POST: APIRoute = ({ locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const t = now();
    await db().batch([
      db().prepare('UPDATE notifications SET read_at = ? WHERE cid = ? AND read_at IS NULL').bind(t, u.cid),
      db().prepare('DELETE FROM notifications WHERE cid = ? AND read_at < ?').bind(u.cid, t - 60 * 86400),
    ]);
    return json({ ok: true });
  });
