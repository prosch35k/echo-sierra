import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { db, now } from '../../../server/db';
import { randomId } from '../../../server/auth';
import { bad, handle, json, need } from '../../../server/http';
export const prerender = false;

const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const MAX = 10 * 1024 * 1024;

/** Upload an image for a lesson (training staff only). */
export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user, 'staff');
    const f = (await request.formData()).get('file');
    if (!(f instanceof File)) return bad('No file was sent.');
    const ext = TYPES[f.type];
    if (!ext) return bad('Use a PNG, JPEG, WebP or GIF image.');
    if (f.size > MAX) return bad('Images can be at most 10 MB.');
    const d = new Date();
    const key = `img/${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}/${randomId(9)}.${ext}`;
    await env.LESSON_MEDIA.put(key, await f.arrayBuffer(), { metadata: { type: f.type } });
    await db().prepare('INSERT INTO media (key, name, type, size, cid, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(key, f.name.slice(0, 200), f.type, f.size, u.cid, now()).run();
    return json({ key });
  });
