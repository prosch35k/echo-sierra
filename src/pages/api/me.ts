import type { APIRoute } from 'astro';
export const prerender = false;

/** Who is logged in, for the header on prebuilt pages. */
export const GET: APIRoute = ({ locals }) => {
  const u = locals.user;
  return Response.json(u ? { cid: u.cid, name: u.name, role: u.role, trainings: u.trainings } : null, { headers: { 'Cache-Control': 'private, no-store' } });
};
