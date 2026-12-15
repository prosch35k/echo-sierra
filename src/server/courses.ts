/** Reading courses, lessons and progress from the database. */
import { db } from './db';
import { canRead, canSeeAll, type User } from './auth';
import { trainings } from './trainings';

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

/** Order courses by the trainings' order (courses for everyone first), then by their own position. */
export async function sortCourses<T extends Course>(cs: T[]) {
  const list = await trainings();
  const at = (t: string) => (t === '' ? -1 : list.indexOf(t) === -1 ? 999 : list.indexOf(t));
  return cs.sort((a, b) => at(a.training) - at(b.training) || a.position - b.position || a.title.localeCompare(b.title));
}

export async function allCourses() {
  const { results } = await db().prepare('SELECT * FROM courses').all<Course>();
  return sortCourses(results);
}

/** Courses this user may read, with how many published lessons each has and how many they finished. */
export async function coursesFor(u: User) {
  const hide = u.role === 'staff' ? '' : `AND ${VISIBLE_SQL}`;
  const { results } = await db()
    .prepare(
      `SELECT c.*,
        (SELECT count(*) FROM lessons l WHERE l.course_id = c.id AND l.published_blocks IS NOT NULL ${hide}) AS lessons,
        (SELECT count(*) FROM progress p JOIN lessons l ON l.id = p.lesson_id
           WHERE l.course_id = c.id AND p.cid = ?1 AND l.published_blocks IS NOT NULL ${hide}) AS done
       FROM courses c`,
    )
    .bind(u.cid)
    .all<Course & { lessons: number; done: number }>();
  return sortCourses(results.filter((c) => canRead(u, c.training) && (c.lessons > 0 || canSeeAll(u))));
}

export async function courseBySlug(slug: string) {
  return db().prepare('SELECT * FROM courses WHERE slug = ?').bind(slug).first<Course>();
}

export interface SectionRow {
  id: number;
  course_id: number;
  parent_id: number | null;
  title: string;
  position: number;
  hidden: number;
  requires: string;
  lockedByParent?: boolean;
  /** Titles of lessons this student must still complete before it opens (students only). */
  locked?: string[];
  /** Titles of the lessons it requires (its own condition), for the editor. */
  needs?: string[];
}
export interface OutlineLesson {
  kind: 'lesson';
  id: number;
  slug: string;
  title: string;
  position: number;
  section_id: number | null;
  done: number | null;
  best: number | null;
  /** Tests: the student's result so far. */
  test: 'passed' | 'pending' | 'failed' | null;
  state: 'draft' | 'published' | 'changed';
  updated_at: number;
  /** Hidden from students and mentors: itself (own) or because a section around it is. */
  hidden: number;
  hiddenByParent?: boolean;
  requires: string;
  lockedByParent?: boolean;
  locked?: string[];
  needs?: string[];
}
export interface OutlineSection extends SectionRow {
  kind: 'section';
  hiddenByParent?: boolean;
  items: (OutlineSection | OutlineLesson)[];
  lessons: number; // lessons inside, all levels
  done: number;
}
export type OutlineItem = OutlineSection | OutlineLesson;

/**
 * A course as a tree: sections, subsections and lessons, each level in its own order.
 * Lessons outside any section come first. With `all`, unpublished lessons are included (for the editor).
 * Hidden lessons and sections are left out unless `showHidden` (training staff).
 * With `enforce` (students), items whose conditions aren't met get `locked`: what to complete first.
 */
export async function outline(courseId: number, cid: number, all = false, showHidden = all, enforce = false) {
  const d = db();
  const [{ results: secs }, { results: ls }] = await Promise.all([
    d.prepare('SELECT * FROM sections WHERE course_id = ?').bind(courseId).all<SectionRow>(),
    d
      .prepare(
        `SELECT l.id, l.slug, ${all ? 'l.title' : 'coalesce(l.published_title, l.title)'} AS title, l.position, l.section_id, l.updated_at, l.hidden, l.requires,
          (SELECT completed_at FROM progress p WHERE p.lesson_id = l.id AND p.cid = ?2) AS done,
          (SELECT round(max(score * 100.0 / max(total, 1))) FROM test_attempts q WHERE q.lesson_id = l.id AND q.cid = ?2 AND q.status = 'marked' AND q.preview = 0) AS best,
          (SELECT CASE WHEN max(q.passed) = 1 THEN 'passed' WHEN max(q.status = 'submitted') = 1 THEN 'pending' WHEN count(*) > 0 THEN 'failed' END
             FROM test_attempts q WHERE q.lesson_id = l.id AND q.cid = ?2 AND q.preview = 0 AND q.mode = 'test' AND q.status <> 'open') AS test,
          CASE WHEN l.published_blocks IS NULL THEN 'draft'
               WHEN l.published_blocks = l.blocks AND l.published_title = l.title THEN 'published' ELSE 'changed' END AS state
         FROM lessons l WHERE l.course_id = ?1 ${all ? '' : 'AND l.published_blocks IS NOT NULL'}`,
      )
      .bind(courseId, cid)
      .all<Omit<OutlineLesson, 'kind'>>(),
  ]);
  const nodes = new Map<number, OutlineSection>(secs.map((s) => [s.id, { ...s, kind: 'section', items: [], lessons: 0, done: 0 }]));
  const root: OutlineItem[] = [];
  for (const s of nodes.values()) (s.parent_id && nodes.get(s.parent_id) ? nodes.get(s.parent_id)!.items : root).push(s);
  for (const l of ls) {
    const item: OutlineLesson = { ...l, kind: 'lesson' };
    (l.section_id && nodes.get(l.section_id) ? nodes.get(l.section_id)!.items : root).push(item);
  }
  const sort = (items: OutlineItem[]) => {
    items.sort((a, b) => a.position - b.position || (a.kind === b.kind ? a.id - b.id : a.kind === 'lesson' ? -1 : 1));
    for (const i of items) if (i.kind === 'section') sort(i.items);
  };
  // Lessons outside any section first, then sections in order.
  // Conditions: an item opens once every lesson it (or a section around it) requires is done.
  const doneIds = new Set(ls.filter((l) => l.done).map((l) => l.id));
  const titleOf = new Map(ls.map((l) => [l.id, l.title]));
  const reqs = (r: string) => {
    try {
      return (JSON.parse(r || '[]') as unknown[]).map(Number).filter((n) => titleOf.has(n));
    } catch {
      return [];
    }
  };
  const lock = (items: OutlineItem[], parentMissing: string[]) => {
    for (const i of items) {
      const own = reqs(i.requires);
      i.needs = own.map((id) => titleOf.get(id)!);
      const missing = [...parentMissing, ...own.filter((id) => !doneIds.has(id)).map((id) => titleOf.get(id)!)];
      i.locked = enforce ? [...new Set(missing)] : [];
      i.lockedByParent = enforce && parentMissing.length > 0;
      if (i.kind === 'section') lock(i.items, enforce ? missing : []);
    }
  };
  lock(root, []);
  // Hiding a section hides everything in it.
  const mark = (items: OutlineItem[], parentHidden: boolean): OutlineItem[] =>
    items
      .map((i) => {
        i.hiddenByParent = parentHidden;
        if (i.kind === 'section') i.items = mark(i.items, parentHidden || !!i.hidden);
        return i;
      })
      .filter((i) => showHidden || !(i.hidden || i.hiddenByParent));
  const shown = mark(root, false);
  const loose = shown.filter((i) => i.kind === 'lesson');
  const tops = shown.filter((i) => i.kind === 'section');
  sort(loose);
  sort(tops);
  const count = (s: OutlineSection): [number, number] => {
    let n = 0, d2 = 0;
    for (const i of s.items) {
      if (i.kind === 'lesson') { n++; if (i.done) d2++; }
      else { const [a, b] = count(i); n += a; d2 += b; }
    }
    s.lessons = n; s.done = d2;
    return [n, d2];
  };
  tops.forEach((s) => count(s as OutlineSection));
  const tree = [...loose, ...tops];
  const flat: OutlineLesson[] = [];
  const walk = (items: OutlineItem[]) => items.forEach((i) => (i.kind === 'lesson' ? flat.push(i) : walk(i.items)));
  walk(tree);
  return { tree, lessons: flat, sections: [...nodes.values()] };
}

/** Published lessons of a course in reading order, with this user's progress. */
export async function lessonsFor(courseId: number, cid: number) {
  return (await outline(courseId, cid)).lessons;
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

/** "just now", "5 minutes ago", "3 days ago"... for a Unix time in seconds. */
export const ago = (t: number | null | undefined) => {
  if (!t) return '';
  const s = Math.max(0, Math.floor(Date.now() / 1000) - t);
  const steps: [number, string][] = [[31536000, 'year'], [2592000, 'month'], [604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [n, w] of steps) if (s >= n) { const k = Math.floor(s / n); return `${k} ${w}${k === 1 ? '' : 's'} ago`; }
  return 'just now';
};

/** SQL condition: lesson `l` is not hidden, itself or by its section or the section around that. */
export const VISIBLE_SQL = `l.hidden = 0 AND NOT EXISTS (SELECT 1 FROM sections s WHERE s.id = l.section_id
  AND (s.hidden = 1 OR EXISTS (SELECT 1 FROM sections p WHERE p.id = s.parent_id AND p.hidden = 1)))`;

/** Is this lesson hidden from students and mentors? */
export async function lessonHidden(lessonId: number) {
  return !(await db().prepare(`SELECT 1 FROM lessons l WHERE l.id = ? AND ${VISIBLE_SQL}`).bind(lessonId).first());
}

/** For a student: titles of the lessons they must complete before this lesson opens (empty when it's open). */
export async function lockedFor(cid: number, lessonId: number): Promise<string[]> {
  const d = db();
  const l = await d
    .prepare(
      `SELECT l.requires AS a, s.requires AS b, p.requires AS c FROM lessons l
       LEFT JOIN sections s ON s.id = l.section_id LEFT JOIN sections p ON p.id = s.parent_id WHERE l.id = ?`,
    )
    .bind(lessonId)
    .first<{ a: string; b: string | null; c: string | null }>();
  if (!l) return [];
  const ids = new Set<number>();
  for (const r of [l.a, l.b, l.c]) {
    try {
      for (const n of JSON.parse(r || '[]') as unknown[]) if (Number.isInteger(Number(n))) ids.add(Number(n));
    } catch {}
  }
  if (!ids.size) return [];
  const list = [...ids];
  const { results } = await d
    .prepare(
      `SELECT l.id, coalesce(l.published_title, l.title) AS title, (SELECT 1 FROM progress p WHERE p.lesson_id = l.id AND p.cid = ?) AS done
       FROM lessons l WHERE l.id IN (${list.map(() => '?').join(',')})`,
    )
    .bind(cid, ...list)
    .all<{ id: number; title: string; done: number | null }>();
  return results.filter((r) => !r.done).map((r) => r.title);
}
