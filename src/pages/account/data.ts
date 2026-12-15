import type { APIRoute } from 'astro';
import { exportData } from '../../server/privacy';
export const prerender = false;

/** "Download my data": everything stored about the logged-in person, as a JSON file. */
export const GET: APIRoute = async ({ locals, redirect }) => {
  const u = locals.user;
  if (!u) return redirect('/login/?next=/privacy/');
  const data = await exportData(u.cid);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="echo-sierra-data-${u.cid}.json"`,
      'Cache-Control': 'private, no-store',
    },
  });
};
