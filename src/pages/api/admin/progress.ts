import type { APIRoute } from 'astro';
import { db } from '../../../server/db';
import { ROLE_SQL, splitTrainings, TRAININGS_SQL, type User } from '../../../server/auth';
import { coursesFor, outline } from '../../../server/courses';
import { handle, json, need } from '../../../server/http';
export const prerender = false;

/**
 * One person's progress in the courses they can read, for the Access page.
 * GET ?cid=…  (training staff only)
 */
export const GET: APIRoute = ({ url, locals }) =>
  handle(async () => {
    const me = need(locals.user);
    if (me.role !== 'staff') throw Object.assign(new Error('Only training staff can see this.'), { status: 403 });
    const cid = Number(url.searchParams.get('cid'));
    const row = await db()
      .prepare(`SELECT u.cid, u.name, u.rating, ${ROLE_SQL()} AS role, ${TRAININGS_SQL} AS trainings FROM users u WHERE u.cid = ?`)
      .bind(cid)
      .first<Omit<User, 'trainings'> & { trainings: string | null }>();
    if (!row) throw Object.assign(new Error('No such person.'), { status: 404 });
    // Their own view of the courses: what a student sees, hidden lessons left out.
    const who: User = { ...row, role: row.role === 'staff' || row.role === 'examiner' ? 'mentor' : row.role, trainings: splitTrainings(row.trainings) };
    const courses = await coursesFor(who);
    const out = await Promise.all(
      courses.map(async (c) => {
        const { lessons } = await outline(c.id, cid, false, false, false);
        const last = await db()
          .prepare('SELECT max(p.completed_at) AS t FROM progress p JOIN lessons l ON l.id = p.lesson_id WHERE p.cid = ? AND l.course_id = ?')
          .bind(cid, c.id)
          .first<{ t: number | null }>();
        const next = lessons.find((l) => !l.done);
        return {
          title: c.title,
          slug: c.slug,
          training: c.training,
          lessons: lessons.length,
          done: lessons.filter((l) => l.done).length,
          last: last?.t ?? null,
          next: next ? next.title : null,
          tests: lessons.filter((l) => l.test).map((l) => ({ title: l.title, slug: l.slug, state: l.test, best: l.best })),
        };
      }),
    );
    return json({ courses: out });
  });
