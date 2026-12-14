/**
 * Test login. On your own computer (`npm run dev:test`) it needs nothing. On the real site it only
 * works while the TEST_LOGIN_KEY secret is set, and only with that key: a stopgap until VATSIM login is ready.
 */
import { env } from 'cloudflare:workers';

export const devMode = () => env.DEV_LOGIN === '1';
const key = () => String((env as any).TEST_LOGIN_KEY ?? '');
/** Is a test login offered at all? Keys shorter than 16 characters are ignored, so a weak one can't be used. */
export const testLoginOn = () => devMode() || key().length >= 16;
export const needsKey = () => !devMode();

async function digest(s: string) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}
/** Compare the typed key with the secret without leaking how much of it matched. */
export async function keyOk(typed: string) {
  if (devMode()) return true;
  if (key().length < 16) return false;
  const [a, b] = await Promise.all([digest(typed), digest(key())]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
