/**
 * Personal data: everything Echo Sierra keeps about a person, how to hand it over, and how to delete it.
 * The privacy notice (/privacy/) describes the same things in plain words; keep them in step.
 */
import { db, now } from './db';
import { adminCids } from './auth';

/** Accounts with no login for this long are deleted, with everything that belongs to them. */
export const INACTIVE_DAYS = 730;

/** Everything stored about one person, for "Download my data". */
export async function exportData(cid: number) {
  const d = db();
  const all = async (sql: string) => (await d.prepare(sql).bind(cid).all()).results;
  const user = await d.prepare('SELECT cid, name, rating, role, created_at, last_seen FROM users WHERE cid = ?').bind(cid).first();
  if (!user) return null;
  const iso = (t: unknown) => (typeof t === 'number' && t > 0 ? new Date(t * 1000).toISOString() : null);
  return {
    exported_at: new Date().toISOString(),
    about: 'Everything Echo Sierra stores about you. Times are in UTC.',
    account: { ...user, created_at: iso(user.created_at), last_seen: iso(user.last_seen) },
    trainings: (await all('SELECT code FROM user_trainings WHERE cid = ? ORDER BY code')).map((r) => r.code),
    lessons_completed: (
      await all(
        `SELECT c.title AS course, l.title AS lesson, p.completed_at FROM progress p
         JOIN lessons l ON l.id = p.lesson_id JOIN courses c ON c.id = l.course_id WHERE p.cid = ? ORDER BY p.completed_at`,
      )
    ).map((r) => ({ ...r, completed_at: iso(r.completed_at) })),
    tests: (
      await all(
        `SELECT c.title AS course, l.title AS lesson, a.mode, a.status, a.score, a.total, a.passed, a.started_at, a.submitted_at, a.marked_at,
           a.answers, a.marks, a.comments, a.questions
         FROM test_attempts a JOIN lessons l ON l.id = a.lesson_id JOIN courses c ON c.id = l.course_id
         WHERE a.cid = ? AND a.preview = 0 ORDER BY a.started_at`,
      ).catch(() => [])
    ).map((r: any) => ({
      ...r,
      passed: r.passed === null ? null : Boolean(r.passed),
      started_at: iso(r.started_at),
      submitted_at: iso(r.submitted_at),
      marked_at: iso(r.marked_at),
      answers: parse(r.answers),
      marks: parse(r.marks),
      comments: parse(r.comments),
      questions: parse(r.questions),
    })),
    practice_quizzes: (await all('SELECT lesson_id, block_id, score, total, created_at FROM quiz_attempts WHERE cid = ?').catch(() => [])).map((r: any) => ({
      ...r,
      created_at: iso(r.created_at),
    })),
    sessions_booked: (
      await all(
        `SELECT s.start_at, s.end_at, s.place, b.created_at AS booked_at FROM booking_signups b JOIN booking_sessions s ON s.id = b.session_id WHERE b.cid = ?`,
      )
    ).map((r: any) => ({ start: iso(r.start_at), end: iso(r.end_at), place: r.place, booked_at: iso(r.booked_at) })),
    sessions_offered_as_mentor: (await all('SELECT start_at, end_at, place, note FROM booking_sessions WHERE mentor = ?')).map((r: any) => ({
      start: iso(r.start_at),
      end: iso(r.end_at),
      place: r.place,
      note: r.note,
    })),
    competency: await Promise.all(
      (await all(`SELECT s.id, s.training, s.created_at, coalesce(nullif(m.name, ''), 'CID ' || s.added_by) AS mentor FROM comp_students s LEFT JOIN users m ON m.cid = s.added_by WHERE s.cid = ?`)).map(async (r: any) => {
        const items = parse(((await d.prepare('SELECT items FROM comp_lists WHERE training = ?').bind(r.training).first<{ items: string }>())?.items) ?? '[]') as { id: string; text: string }[];
        const ticks = (await d.prepare('SELECT item, at FROM comp_checks WHERE student_id = ?').bind(r.id).all<{ item: string; at: number }>()).results;
        return {
          training: r.training,
          mentor: r.mentor,
          added_at: iso(r.created_at),
          shown: ticks.map((t) => ({ item: items.find((i) => i.id === t.item)?.text ?? t.item, ticked_at: iso(t.at) })),
          still_to_show: items.filter((i) => !ticks.some((t) => t.item === i.id)).map((i) => i.text),
        };
      }),
    ),
    notifications: (await all('SELECT text, link, created_at FROM notifications WHERE cid = ? ORDER BY created_at')).map((r: any) => ({
      ...r,
      created_at: iso(r.created_at),
    })),
  };
}
const parse = (s: unknown) => {
  try {
    return typeof s === 'string' ? JSON.parse(s) : s;
  } catch {
    return s;
  }
};

/**
 * Delete a person and everything that is about them.
 * Work they did as staff (lesson edits, amendment entries, marks, to-do items) stays, but no longer names them.
 */
export async function deletePerson(cid: number) {
  const d = db();
  await d.batch([
    // Things about them
    d.prepare('DELETE FROM sessions WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM progress WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM quiz_attempts WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM test_attempts WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM test_grants WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM booking_signups WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM booking_sessions WHERE mentor = ?').bind(cid),
    d.prepare('DELETE FROM notifications WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM user_trainings WHERE cid = ?').bind(cid),
    d.prepare('DELETE FROM comp_checks WHERE student_id IN (SELECT id FROM comp_students WHERE cid = ?)').bind(cid),
    d.prepare('DELETE FROM comp_students WHERE cid = ?').bind(cid),
    // Their name comes off work they did for others
    d.prepare('UPDATE test_attempts SET marked_by = NULL WHERE marked_by = ?').bind(cid),
    d.prepare('UPDATE revisions SET cid = NULL WHERE cid = ?').bind(cid),
    d.prepare('UPDATE lessons SET updated_by = NULL WHERE updated_by = ?').bind(cid),
    d.prepare('UPDATE media SET cid = NULL WHERE cid = ?').bind(cid),
    d.prepare('UPDATE course_amendments SET cid = 0 WHERE cid = ?').bind(cid),
    d.prepare('UPDATE staff_todos SET assignee = NULL WHERE assignee = ?').bind(cid),
    d.prepare('UPDATE staff_todos SET done_by = 0 WHERE done_by = ?').bind(cid),
    d.prepare('UPDATE staff_todos SET created_by = 0 WHERE created_by = ?').bind(cid),
    // A mentor's competency list is theirs alone, so it goes with them
    d.prepare('DELETE FROM comp_checks WHERE student_id IN (SELECT id FROM comp_students WHERE added_by = ?)').bind(cid),
    d.prepare('DELETE FROM comp_students WHERE added_by = ?').bind(cid),
    d.prepare('UPDATE comp_checks SET by_cid = 0 WHERE by_cid = ?').bind(cid),
    d.prepare('UPDATE comp_lists SET updated_by = NULL WHERE updated_by = ?').bind(cid),
    d.prepare('DELETE FROM users WHERE cid = ?').bind(cid),
  ]);
}

/** Can this person's account be deleted? Returns a reason when it can't. */
export async function cantDelete(cid: number) {
  if (adminCids().includes(cid)) return 'This account is set as staff in the site settings (ADMIN_CIDS), so it can’t be deleted until it’s removed there.';
  const staff = await db().prepare("SELECT count(*) AS n FROM users WHERE role = 'staff' AND cid <> ?").bind(cid).first<{ n: number }>();
  const me = await db().prepare('SELECT role FROM users WHERE cid = ?').bind(cid).first<{ role: string }>();
  if (me?.role === 'staff' && !staff?.n) return 'You are the only training staff member. Make someone else staff first.';
  return '';
}

/** Housekeeping, run now and then: old accounts, expired logins and old records of failed test logins. */
export async function purgeOld() {
  const d = db();
  const t = now();
  const admins = adminCids();
  const { results } = await d
    .prepare(`SELECT cid FROM users WHERE last_seen < ? AND created_at < ? ${admins.length ? `AND cid NOT IN (${admins.map(() => '?').join(',')})` : ''}`)
    .bind(t - INACTIVE_DAYS * 86400, t - INACTIVE_DAYS * 86400, ...admins)
    .all<{ cid: number }>();
  for (const r of results) if (!(await cantDelete(r.cid))) await deletePerson(r.cid);
  // Competency records for people who never logged in, untouched for as long
  const stale = t - INACTIVE_DAYS * 86400;
  await d.batch([
    d.prepare('DELETE FROM comp_checks WHERE student_id IN (SELECT id FROM comp_students WHERE updated_at < ? AND cid NOT IN (SELECT cid FROM users))').bind(stale),
    d.prepare('DELETE FROM comp_students WHERE updated_at < ? AND cid NOT IN (SELECT cid FROM users)').bind(stale),
  ]);
  await d.batch([
    d.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
    d.prepare('DELETE FROM oauth_states WHERE created_at < ?').bind(t - 600),
    d.prepare('DELETE FROM login_failures WHERE at < ?').bind(t - 86400),
  ]);
  return results.length;
}
