import type { APIRoute } from 'astro';
import { COOKIE } from '../../server/auth';
import { cantDelete, deletePerson } from '../../server/privacy';
export const prerender = false;

/** "Delete my account and data". The form asks for the person's CID to make sure it isn't clicked by mistake. */
export const POST: APIRoute = async ({ locals, request, cookies, redirect }) => {
  const u = locals.user;
  if (!u) return redirect('/login/?next=/privacy/');
  const f = await request.formData();
  if (String(f.get('confirm') ?? '').trim() !== String(u.cid)) return redirect('/privacy/?del=confirm#your-data');
  const why = await cantDelete(u.cid);
  if (why) return redirect(`/privacy/?del=blocked&why=${encodeURIComponent(why)}#your-data`);
  await deletePerson(u.cid);
  cookies.delete(COOKIE, { path: '/' });
  return redirect('/login/?deleted=1');
};
