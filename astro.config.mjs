// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// The site runs on Cloudflare Workers at the root of its address, so BASE_PATH stays "/".
export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  base: process.env.BASE_PATH || '/',
  // Pages are built ahead of time unless they say `export const prerender = false`;
  // those (login, courses, editor) run on Cloudflare Workers.
  adapter: cloudflare(),
});
