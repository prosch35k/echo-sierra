import { bindings, defineConfig } from 'cf/config';

// Cloudflare setup for Echo Sierra.
// The database (D1) and the image store (KV) are created automatically on the first deploy.
export default defineConfig(() => ({
  worker: {
    name: 'echo-sierra',
    compatibilityDate: '2026-12-01',
    env: {
      DB: bindings.d1({ name: 'echo-sierra' }),
      // Lesson images. Workers KV: included in the free plan, no card needed (R2 would need one).
      LESSON_MEDIA: bindings.kv({ id: '0e64a226deab42f4b2c6ed1687a190c1' }),
      // Used by Astro itself. Created on the first deploy; the id ties it to that namespace.
      SESSION: bindings.kv({ id: 'dc78ab1961bc4a00a3fd191ae548b265' }),
      // VATSIM Connect (the login). Set as GitHub variables/secrets, see .github/workflows/deploy.yml.
      // VATSIM_AUTH_URL is https://auth-dev.vatsim.net for testing, https://auth.vatsim.net for real.
      VATSIM_AUTH_URL: bindings.text(process.env.VATSIM_AUTH_URL || 'https://auth-dev.vatsim.net'),
      VATSIM_CLIENT_ID: bindings.text(process.env.VATSIM_CLIENT_ID || ''),
      VATSIM_CLIENT_SECRET: bindings.secret(),
      // CIDs that are always training staff (comma separated). Can be overridden with the GitHub variable ADMIN_CIDS,
      // e.g. to add a VATSIM test account while testing. Everyone else is given a role by staff.
      ADMIN_CIDS: bindings.text(process.env.ADMIN_CIDS || '1584282'),
      // Temporary test login on the real site, for before the VATSIM client exists. When this secret is set,
      // the login page offers a test login that asks for it. Delete the secret to switch the test login off.
      TEST_LOGIN_KEY: bindings.secret(),
      // Local test login with made-up users. Never set this to "1" on the real site.
      // Only switched on by `npm run dev:test` on your own computer (or ES_DEV_LOGIN=1).
      DEV_LOGIN: bindings.text(process.env.ES_DEV_LOGIN === '1' || process.env.npm_lifecycle_event === 'dev:test' ? '1' : '0'),
    },
  },
}));
