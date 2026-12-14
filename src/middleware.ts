import { defineMiddleware } from 'astro:middleware';
import { ensureSchema } from './server/db';
import { currentUser } from './server/auth';

/**
 * Runs before every on-demand page and API call (not the prebuilt public pages):
 * makes sure the database is set up, finds the logged-in user, and blocks
 * cross-site form posts.
 */
export const onRequest = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) return next();

  const m = ctx.request.method;
  if (m !== 'GET' && m !== 'HEAD') {
    const origin = ctx.request.headers.get('origin');
    if (origin && origin !== ctx.url.origin) return new Response('Cross-site request refused', { status: 403 });
  }

  await ensureSchema();
  ctx.locals.user = await currentUser(ctx.cookies);
  const res = await next();
  // Pages behind a login must never be cached by a browser or proxy for someone else.
  if (ctx.locals.user && !res.headers.has('Cache-Control')) res.headers.set('Cache-Control', 'private, no-store');
  return res;
});
