/** VATSIM Connect (OAuth 2) — the "Log in with VATSIM" flow. */
import { env } from 'cloudflare:workers';
import { db, now } from './db';
import { randomId } from './auth';

const base = () => String(env.VATSIM_AUTH_URL || 'https://auth-dev.vatsim.net').replace(/\/$/, '');
export const vatsimConfigured = () => Boolean(env.VATSIM_CLIENT_ID && env.VATSIM_CLIENT_SECRET);

/** Only allow redirects back to a path on this site. */
export const safeNext = (n: string | null | undefined) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/learn/');

export async function authorizeUrl(origin: string, next: string) {
  const state = randomId(18);
  const t = now();
  await db().batch([
    db().prepare('DELETE FROM oauth_states WHERE created_at < ?').bind(t - 600),
    db().prepare('INSERT INTO oauth_states (state, next, created_at) VALUES (?, ?, ?)').bind(state, safeNext(next), t),
  ]);
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: env.VATSIM_CLIENT_ID,
    redirect_uri: `${origin}/auth/callback`,
    scope: 'full_name vatsim_details',
    state,
  });
  return `${base()}/oauth/authorize?${q}`;
}

/** Finish the login: check the state, swap the code for a token, and read who the user is. */
export async function finishLogin(origin: string, code: string, state: string) {
  const row = await db()
    .prepare('DELETE FROM oauth_states WHERE state = ? AND created_at > ? RETURNING next')
    .bind(state, now() - 600)
    .first<{ next: string }>();
  if (!row) throw new Error('The login link has expired. Please try again.');

  const tok = await fetch(`${base()}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: env.VATSIM_CLIENT_ID,
      client_secret: env.VATSIM_CLIENT_SECRET,
      redirect_uri: `${origin}/auth/callback`,
      code,
    }),
  });
  if (!tok.ok) throw new Error('VATSIM did not accept the login. Please try again.');
  const { access_token } = (await tok.json()) as { access_token?: string };
  if (!access_token) throw new Error('VATSIM did not accept the login. Please try again.');

  const me = await fetch(`${base()}/api/user`, { headers: { Authorization: `Bearer ${access_token}`, Accept: 'application/json' } });
  if (!me.ok) throw new Error('Could not read your VATSIM details. Please try again.');
  const { data } = (await me.json()) as {
    data: { cid: string | number; personal?: { name_first?: string; name_last?: string; name_full?: string }; vatsim?: { rating?: { short?: string } } };
  };
  const cid = Number(data.cid);
  const name = data.personal?.name_full || [data.personal?.name_first, data.personal?.name_last].filter(Boolean).join(' ') || `CID ${cid}`;
  return { cid, name, rating: data.vatsim?.rating?.short ?? '', next: row.next };
}
