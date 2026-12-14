import type { APIRoute } from 'astro';
import { keyOk, testLoginOn } from '../../server/testlogin';
import { signIn } from '../../server/auth';
import { db } from '../../server/db';
import { safeNext } from '../../server/vatsim';
export const prerender = false;

/** Test login: on your own computer, or on the real site with the TEST_LOGIN_KEY secret. */
export const POST: APIRoute = async ({ request, url, cookies, redirect }) => {
  if (!testLoginOn()) return new Response('Not found', { status: 404 });
  const f = await request.formData();
  if (!(await keyOk(String(f.get('key') ?? '')))) return redirect('/login/?error=' + encodeURIComponent('Wrong test key.'));
  const cid = Number(f.get('cid'));
  const name = String(f.get('name') || `Test user ${cid}`);
  const role = ['student', 'mentor', 'staff'].includes(String(f.get('role'))) ? String(f.get('role')) : 'student';
  const training = String(f.get('training') || '') || null;
  if (!cid) return redirect('/login/');
  await signIn(cookies, url.protocol === 'https:', { cid, name, rating: String(f.get('rating') || 'OBS') });
  await db().prepare('UPDATE users SET role = ?, training = ? WHERE cid = ?').bind(role, training, cid).run();
  return redirect(safeNext(String(f.get('next') || '')));
};
