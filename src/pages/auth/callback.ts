import type { APIRoute } from 'astro';
import { finishLogin } from '../../server/vatsim';
import { signIn } from '../../server/auth';
export const prerender = false;

export const GET: APIRoute = async ({ url, cookies, redirect }) => {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const fail = (m: string) => redirect('/login/?error=' + encodeURIComponent(m));
  if (url.searchParams.get('error')) return fail('The login was cancelled.');
  if (!code || !state) return fail('Something went wrong with the login. Please try again.');
  try {
    const u = await finishLogin(url.origin, code, state);
    await signIn(cookies, url.protocol === 'https:', u);
    return redirect(u.next);
  } catch (e) {
    return fail((e as Error).message);
  }
};
