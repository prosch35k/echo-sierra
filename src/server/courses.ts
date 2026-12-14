/** Reading courses, lessons and progress from the database. */
import { db } from './db';
import { canRead, canSeeAll, type User } from './auth';
import { TRAININGS } from './trainings';

export interface Course {
  id: number;
  slug: string;
  title: string;
  training: string;
  summary: string;
  position: number;
}
export interface LessonRow {
  id: number;
  course_id: number;
  slug: string;
  title: string;
  position: number;
  blocks: string;
  published_title: string | null;
  published_blocks: string | null;
  updated_by: number | null;
  updated_at: number;
  published_at: number | null;
}

/** Order courses along the training path, then by their own position. */
const trainingOrder = (t: string) => (t === '' ? -1 : TRAININGS.indexOf(t) === -1 ? 999 : TRAININGS.indexOf(t));
export const sortCourses = (cs: Course[]) =>
  cs.sort((a, b) => trainingOrder(a.training) - trainingOrder(b.training) || a.position - b.position || a.title.localeCompare(b.title));

export async function allCourses() {
  const { results } = await db().prepare('SELECT * FROM courses').all<Course>();
  return sortCourses(results);
}

/** Courses this user may read, with how many published lessons each has and how many they finished. */
export async function coursesFor(u: User) {
  const { results } = await db()
    .prepare(
      `SELECT c.*,
        (SELECT count(*) FROM lessons l WHERE l.course_id = c.id AND l.published_blocks IS NOT NULL) AS lessons,
        (SELECT count(*) FROM progress p JOIN lessons l ON l.id = p.lesson_id
           WHERE l.course_id = c.id AND p.cid = ?1 AND l.published_blocks IS NOT NULL) AS done
       FROM courses c`,
    )
    .bind(u.cid)
    .all<Course & { lessons: number; done: number }>();
  return sortCourses(results.filter((c) => canRead(u, c.training) && (c.lessons > 0 || canSeeAll(u))));
}

export async function courseBySlug(slug: string) {
  return db().prepare('SELECT * FROM courses WHERE slug = ?').bind(slug).first<Course>();
}

/** Published lessons of a course, in order, with this user's progress. */
export async function lessonsFor(courseId: number, cid: number) {
  const { results } = await db()
    .prepare(
      `SELECT l.id, l.slug, coalesce(l.published_title, l.title) AS title, l.position,
        (SELECT completed_at FROM progress p WHERE p.lesson_id = l.id AND p.cid = ?2) AS done,
        (SELECT max(score * 100 / max(total, 1)) FROM quiz_attempts q WHERE q.lesson_id = l.id AND q.cid = ?2) AS best
       FROM lessons l WHERE l.course_id = ?1 AND l.published_blocks IS NOT NULL ORDER BY l.position, l.id`,
    )
    .bind(courseId, cid)
    .all<{ id: number; slug: string; title: string; position: number; done: number | null; best: number | null }>();
  return results;
}

export async function lessonBySlug(courseId: number, slug: string) {
  return db().prepare('SELECT * FROM lessons WHERE course_id = ? AND slug = ?').bind(courseId, slug).first<LessonRow>();
}

/** Make a URL-friendly name: "Phraseology & R/T" -> "phraseology-r-t". */
export function slugify(s: string) {
  const out = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return out || 'untitled';
}

export const fmtDate = (t: number | null | undefined) => {
  if (!t) return '';
  const d = new Date(t * 1000);
  const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${String(d.getUTCDate()).padStart(2, '0')} ${M[d.getUTCMonth()]} ${d.getUTCFullYear()} ${d.toISOString().slice(11, 16).replace(':', '')}Z`;
};
