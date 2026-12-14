import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
export const prerender = false;

/** Lesson images. Only for logged-in users, like the lessons themselves. */
export const GET: APIRoute = async ({ params, locals }) => {
  if (!locals.user) return new Response('Not found', { status: 404 });
  const key = String(params.key ?? '');
  if (!/^img\/[\w./-]+$/.test(key)) return new Response('Not found', { status: 404 });
  const obj = await env.MEDIA.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
