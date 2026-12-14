/**
 * Sessions and roles.
 *
 * Login is VATSIM Connect (OAuth 2). After login the user gets a random session id in an
 * HttpOnly cookie; the session row in the database says who it belongs to.
 * Roles (student / mentor / staff) and a student's training are kept by Echo Sierra itself
 * and set by training staff on the People page. CIDs in ADMIN_CIDS are always staff.
 */
import { env } from 'cloudflare:workers';
import type { AstroCookies } from 'astro';
import { db, now } from './db';

export type Role = 'student' | 'mentor' | 'staff';
export interface User {
  cid: number;
  name: string;
  rating: string;
  role: Role;
  training: string | null;
}

export const COOKIE = 'es_session';
const DAYS = 30;

export const adminCids = () =>
  String(env.ADMIN_CIDS ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter(Boolean);

export function randomId(bytes = 24) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);
}

/** Create or update the user after a successful login and start a session. */
export async function signIn(cookies: AstroCookies, secure: boolean, p: { cid: number; name: string; rating: string }) {
  const d = db();
  const t = now();
  const staff = adminCids().includes(p.cid);
  await d
    .prepare(
      `INSERT INTO users (cid, name, rating, role, created_at, last_seen) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT(cid) DO UPDATE SET name = ?2, rating = ?3, last_seen = ?5, role = CASE WHEN ?6 THEN 'staff' ELSE role END`,
    )
    .bind(p.cid, p.name, p.rating, staff ? 'staff' : 'student', t, staff ? 1 : 0)
    .run();
  const id = randomId();
  await d.batch([
    d.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
    d.prepare('INSERT INTO sessions (id, cid, expires_at) VALUES (?, ?, ?)').bind(id, p.cid, t + DAYS * 86400),
  ]);
  cookies.set(COOKIE, id, { path: '/', httpOnly: true, secure, sameSite: 'lax', maxAge: DAYS * 86400 });
}

export async function currentUser(cookies: AstroCookies): Promise<User | null> {
  const id = cookies.get(COOKIE)?.value;
  if (!id) return null;
  const u = await db()
    .prepare(
      `SELECT u.cid, u.name, u.rating, u.role, u.training FROM sessions s JOIN users u ON u.cid = s.cid
       WHERE s.id = ? AND s.expires_at > ?`,
    )
    .bind(id, now())
    .first<User>();
  return u ?? null;
}

export async function signOut(cookies: AstroCookies) {
  const id = cookies.get(COOKIE)?.value;
  if (id) await db().prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
  cookies.delete(COOKIE, { path: '/' });
}

export const isStaff = (u: User | null | undefined) => u?.role === 'staff';
export const canSeeAll = (u: User | null | undefined) => u?.role === 'staff' || u?.role === 'mentor';

/** May this user read a course for the given training? '' means the course is for everyone. */
export const canRead = (u: User, training: string) => canSeeAll(u) || training === '' || training === u.training;

export const ROLE_LABEL: Record<Role, string> = { student: 'Student', mentor: 'Mentor', staff: 'Training staff' };
