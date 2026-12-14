import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { db, now } from '../../../server/db';
import { bad, handle, json, need } from '../../../server/http';
export const prerender = false;

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** Store one image from an import file under the name the lessons already use. Training staff only. */
export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user, 'staff');
    const f = await request.formData();
    const key = String(f.get('key') ?? '');
    const file = f.get('file');
    const m = key.match(/^img\/moodle\/[\w-]{8,40}\.(png|jpg|webp|gif)$/);
    if (!m || !(file instanceof File)) return bad('Not an image from an import file.');
    if (file.size > 10 * 1024 * 1024) return bad('Image too large.');
    await env.LESSON_MEDIA.put(key, await file.arrayBuffer(), { metadata: { type: TYPES[m[1]] } });
    await db().prepare('INSERT OR IGNORE INTO media (key, name, type, size, cid, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(key, key.split('/').pop(), TYPES[m[1]], file.size, u.cid, now()).run();
    return json({ key });
  });
