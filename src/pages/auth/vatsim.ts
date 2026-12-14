import type { APIRoute } from 'astro';
import { authorizeUrl, vatsimConfigured } from '../../server/vatsim';
export const prerender = false;

export const GET: APIRoute = async ({ url, redirect }) => {
  if (!vatsimConfigured()) return redirect('/login/?error=' + encodeURIComponent('VATSIM login is not set up yet.'));
  return redirect(await authorizeUrl(url.origin, url.searchParams.get('next') ?? ''));
};
