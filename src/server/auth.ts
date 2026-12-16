/**
 * Sessions and roles.
 *
 * Login is VATSIM Connect (OAuth 2). After login the user gets a random session id in an
 * HttpOnly cookie; the session row in the database says who it belongs to.
 * Roles (see Role below) and the trainings a person has are kept by Echo Sierra itself
 * and set by training staff on the Access page. CIDs in ADMIN_CIDS are always staff.
 */
import { purgeOld } from './privacy';
import { env } from 'cloudflare:workers';
import type { AstroCookies } from 'astro';
import { db, now } from './db';

/**
 * student: reads the courses for their trainings and takes the tests.
 * visiting: like a student, but tests are optional: they can mark test lessons as done themselves.
 * mentor: reads the courses for the trainings they've been given (like a student, without locks), adds booking sessions, uses mentor tools.
 * examiner (shown as "Staff"): sees every course, marks tests and adds booking sessions. Can't edit anything.
 * staff (shown as "Training staff"): everything, including editing.
 */
export type Role = 'student' | 'visiting' | 'mentor' | 'examiner' | 'staff';
export const ROLES: Role[] = ['student', 'visiting', 'mentor', 'examiner', 'staff'];
/** The users table keeps a base role (student, mentor or staff) in `role` and the new roles in `role_ext`. */
export const ROLE_SQL = (u = 'u') => `coalesce(${u}.role_ext, ${u}.role)`;
export const baseRole = (r: Role) => (r === 'visiting' ? 'student' : r === 'examiner' ? 'mentor' : r);
export const extRole = (r: Role) => (r === 'visiting' || r === 'examiner' ? r : null);
export interface User {
  cid: number;
  name: string;
  rating: string;
  role: Role;
  /** Trainings this person has been given; they can read the courses for each of them. */
  trainings: string[];
}

/** SQL for one person's trainings (in the Trainings page order), joined with ", ". Expects the users table as u. */
export const TRAININGS_SQL = `(SELECT group_concat(code, ', ') FROM (SELECT ut.code FROM user_trainings ut LEFT JOIN trainings t ON t.code = ut.code
  WHERE ut.cid = u.cid ORDER BY coalesce(t.position, 999), ut.code))`;
export const splitTrainings = (s: string | null | undefined) => (s ? s.split(', ') : []);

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
       ON CONFLICT(cid) DO UPDATE SET name = ?2, rating = ?3, last_seen = ?5, role = CASE WHEN ?6 THEN 'staff' ELSE role END, role_ext = CASE WHEN ?6 THEN NULL ELSE role_ext END`,
    )
    .bind(p.cid, p.name, p.rating, staff ? 'staff' : 'student', t, staff ? 1 : 0)
    .run();
  // Now and then (about one login in twenty), clear out old accounts and expired records.
  if (Math.random() < 0.05) await purgeOld().catch(() => {});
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
      `SELECT u.cid, u.name, u.rating, ${ROLE_SQL()} AS role, ${TRAININGS_SQL} AS trainings FROM sessions s JOIN users u ON u.cid = s.cid
       WHERE s.id = ? AND s.expires_at > ?`,
    )
    .bind(id, now())
    .first<Omit<User, 'trainings'> & { trainings: string | null }>();
  return u ? { ...u, trainings: splitTrainings(u.trainings) } : null;
}

export async function signOut(cookies: AstroCookies) {
  const id = cookies.get(COOKIE)?.value;
  if (id) await db().prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
  cookies.delete(COOKIE, { path: '/' });
}

export const isStaff = (u: User | null | undefined) => u?.role === 'staff';
/** Sees every course, whatever their trainings. */
export const canSeeAll = (u: User | null | undefined) => u?.role === 'staff' || u?.role === 'examiner';
/** Can add and manage practice sessions in booking calendars. */
export const canBook = (u: User | null | undefined) => u?.role === 'staff' || u?.role === 'examiner' || u?.role === 'mentor';
/** Students and visiting controllers: they follow the courses for their trainings, with lessons opening in order. */
export const isLearner = (u: User | null | undefined) => u?.role === 'student' || u?.role === 'visiting';
/** Who may mark tests. */
export const canMark = (u: User | null | undefined) => u?.role === 'staff' || u?.role === 'examiner';

/** May this user read a course for the given training? '' means the course is for everyone. */
export const canRead = (u: User, training: string) => canSeeAll(u) || training === '' || u.trainings.includes(training);

export const ROLE_LABEL: Record<Role, string> = { student: 'Student', visiting: 'Visiting', mentor: 'Mentor', examiner: 'Staff', staff: 'Training staff' };
