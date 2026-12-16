import type { APIRoute } from 'astro';
import { keyOk, testLoginOn } from '../../server/testlogin';
import { signIn, baseRole, extRole, ROLES, type Role } from '../../server/auth';
import { db, now } from '../../server/db';
import { safeNext } from '../../server/vatsim';
export const prerender = false;

/** Test login: on your own computer, or on the real site with the TEST_LOGIN_KEY secret. */
export const POST: APIRoute = async ({ request, url, cookies, redirect }) => {
  if (!testLoginOn()) return new Response('Not found', { status: 404 });
  const f = await request.formData();
  // At most 5 wrong keys per address in 15 minutes, so the key can't simply be guessed.
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const t = now();
  const fails = await db().prepare('SELECT count(*) n FROM login_failures WHERE ip = ? AND at > ?').bind(ip, t - 900).first<{ n: number }>();
  if ((fails?.n ?? 0) >= 5) return redirect('/login/?error=' + encodeURIComponent('Too many wrong keys. Try again in 15 minutes.'));
  if (!(await keyOk(String(f.get('key') ?? '')))) {
    await db().batch([
      db().prepare('DELETE FROM login_failures WHERE at < ?').bind(t - 86400),
      db().prepare('INSERT INTO login_failures (ip, at) VALUES (?, ?)').bind(ip, t),
    ]);
    return redirect('/login/?error=' + encodeURIComponent('Wrong test key.'));
  }
  const cid = Number(f.get('cid'));
  const name = String(f.get('name') || `Test user ${cid}`);
  const role = (ROLES as string[]).includes(String(f.get('role'))) ? (String(f.get('role')) as Role) : 'student';
  const training = String(f.get('training') || '') || null;
  if (!cid) return redirect('/login/');
  await signIn(cookies, url.protocol === 'https:', { cid, name, rating: String(f.get('rating') || 'OBS') });
  // Adds the preset training; ones given on the Access page stay.
  const d = db();
  await d.batch([
    d.prepare('UPDATE users SET role = ?, role_ext = ? WHERE cid = ?').bind(baseRole(role), extRole(role), cid),
    ...(training && role !== 'staff' && role !== 'examiner' ? [d.prepare('INSERT OR IGNORE INTO user_trainings (cid, code) VALUES (?, ?)').bind(cid, training)] : []),
  ]);
  return redirect(safeNext(String(f.get('next') || '')));
};
