import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { signIn } from '../../server/auth';
import { db } from '../../server/db';
import { safeNext } from '../../server/vatsim';
export const prerender = false;

/** Test login with made-up people. Only works when DEV_LOGIN is "1" (on your own computer). */
export const POST: APIRoute = async ({ request, url, cookies, redirect }) => {
  if (env.DEV_LOGIN !== '1') return new Response('Not found', { status: 404 });
  const f = await request.formData();
  const cid = Number(f.get('cid'));
  const name = String(f.get('name') || `Test user ${cid}`);
  const role = String(f.get('role') || 'student');
  const training = String(f.get('training') || '') || null;
  if (!cid) return redirect('/login/');
  await signIn(cookies, url.protocol === 'https:', { cid, name, rating: String(f.get('rating') || 'OBS') });
  await db().prepare('UPDATE users SET role = ?, training = ? WHERE cid = ?').bind(role, training, cid).run();
  return redirect(safeNext(String(f.get('next') || '')));
};
