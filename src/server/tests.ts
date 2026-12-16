/**
 * Tests and practice quizzes in lessons: starting an attempt (drawing random questions),
 * saving answers, handing in, automatic marking and what each person may see afterwards.
 */
import { db, now } from './db';
import { canRead, canSeeAll, type User } from './auth';
import { docHtml, parseBlocks, type QuizBlock } from './blocks';
import { lessonHidden, lockedFor } from './courses';
import { notify } from './notify';
import { answered, forStudent, rightAnswer, score, worth, type Answer, type Question } from '../lib/quiz';

export interface AttemptRow {
  id: number;
  cid: number;
  lesson_id: number;
  block_id: string;
  mode: 'practice' | 'test';
  preview: number;
  questions: string;
  answers: string;
  marks: string;
  comments: string;
  score: number | null;
  total: number;
  status: 'open' | 'submitted' | 'marked';
  started_at: number;
  due_at: number | null;
  submitted_at: number | null;
  marked_at: number | null;
  marked_by: number | null;
  passed: number | null;
}

const err = (message: string, status = 400) => Object.assign(new Error(message), { status });
const GRACE = 60; // seconds after the time limit in which a save or hand-in still counts

/** The quiz block in a lesson, if this person may take it. Staff can use ?draft to try the unpublished version. */
export async function loadQuiz(u: User, lessonId: number, blockId: string, draft: boolean) {
  const row = await db()
    .prepare(
      `SELECT l.title, l.slug, l.blocks, l.published_blocks, c.training, c.slug AS course_slug, c.title AS course_title
       FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = ?`,
    )
    .bind(lessonId)
    .first<{ title: string; slug: string; blocks: string; published_blocks: string | null; training: string; course_slug: string; course_title: string }>();
  const useDraft = draft && u.role === 'staff';
  if (!row || !canRead(u, row.training) || (!useDraft && row.published_blocks === null)) throw err('Lesson not found.', 404);
  if (u.role !== 'staff' && (await lessonHidden(lessonId))) throw err('Lesson not found.', 404);
  if ((u.role === 'student' || u.role === 'visiting') && (await lockedFor(u.cid, lessonId)).length) throw err('This lesson is not open yet.', 403);
  const quiz = parseBlocks(useDraft ? row.blocks : row.published_blocks).find((b) => b.id === blockId && b.type === 'quiz') as QuizBlock | undefined;
  if (!quiz) throw err('This quiz has changed. Reload the page.', 404);
  return { quiz, draft: useDraft, lesson: row };
}

/** The questions for a new attempt: fixed ones as they are, one random question from the pool for each draw. */
export function drawQuestions(quiz: QuizBlock): Question[] {
  const used = new Map<string, Set<string>>();
  const out: Question[] = [];
  for (const it of quiz.items) {
    if (it.t !== 'draw') {
      out.push(it);
      continue;
    }
    const pool = quiz.pools.find((p) => p.id === it.pool);
    const taken = used.get(it.pool) ?? new Set();
    const left = (pool?.questions ?? []).filter((q) => !taken.has(q.id));
    if (!left.length) continue;
    const q = left[Math.floor(Math.random() * left.length)];
    taken.add(q.id);
    used.set(it.pool, taken);
    out.push({ ...q, id: `${it.id}-${q.id}`.slice(0, 80), points: it.points });
  }
  return out;
}

export const parse = <T>(s: string, d: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return d;
  }
};
const round = (n: number) => Math.round(n * 100) / 100;

/** Automatic marks: points for each question, null for essays that training staff mark. */
export function autoMarks(qs: Question[], answers: Answer[]) {
  return qs.map((q, k) => {
    const f = score(q, answers[k] ?? null);
    return f === null ? null : round(f * worth(q));
  });
}

/** Hand an attempt in and mark what can be marked automatically. `pass` is the test's pass mark in percent. */
export async function finish(a: AttemptRow, answers: Answer[] | undefined, pass: number) {
  const qs = parse<Question[]>(a.questions, []);
  const ans = answers ?? parse<Answer[]>(a.answers, []);
  const marks = autoMarks(qs, ans);
  // Practice quizzes don't wait for anyone: essays there are simply not counted.
  const needsPerson = a.mode === 'test' && qs.some((q, k) => q.t === 'essay' && marks[k] === null);
  const counted = qs.filter((q) => a.mode === 'test' || q.t !== 'essay');
  const total = round(counted.reduce((t, q) => t + worth(q), 0));
  const got = round(marks.reduce<number>((t, m) => t + (m ?? 0), 0));
  const t = now();
  await db()
    .prepare(
      `UPDATE test_attempts SET answers = ?, marks = ?, score = ?, total = ?, status = ?, submitted_at = ?, marked_at = ?, passed = ?
       WHERE id = ? AND status = 'open'`,
    )
    .bind(JSON.stringify(ans), JSON.stringify(marks), needsPerson ? null : got, total, needsPerson ? 'submitted' : 'marked', t, needsPerson ? null : t, needsPerson ? null : reached(got, total, pass) ? 1 : 0, a.id)
    .run();
  if (!needsPerson && a.mode === 'test' && !a.preview) await syncDone(a.cid, a.lesson_id, reached(got, total, pass));
  // Written answers to mark: tell training staff. The notification goes away for everyone once someone marks it.
  if (needsPerson && !a.preview) {
    const info = await db()
      .prepare("SELECT coalesce(nullif(u.name, ''), 'CID ' || u.cid) AS name, l.title FROM users u, lessons l WHERE u.cid = ? AND l.id = ?")
      .bind(a.cid, a.lesson_id)
      .first<{ name: string; title: string }>();
    const { results: staff } = await db().prepare("SELECT cid FROM users WHERE role = 'staff' OR role_ext = 'examiner'").all<{ cid: number }>();
    await notify(staff.map((s) => ({ cid: s.cid, text: `${info?.name ?? 'A student'} handed in ${info?.title ?? 'a test'}. It needs marking.`, link: markingLink(a.id) })));
  }
}

/** Where a handed-in test is marked; also identifies its "needs marking" notifications. */
export const markingLink = (id: number) => `/admin/marking/${id}/`;

/** Did a score reach the pass mark (percent)? */
export const reached = (score: number, total: number, pass: number) => (total ? (score / total) * 100 : 100) >= pass - 1e-9;

/** A passed test marks its lesson as done. A test that's marked again and no longer passes un-marks it. */
export async function syncDone(cid: number, lessonId: number, ok: boolean) {
  if (ok) await db().prepare('INSERT OR IGNORE INTO progress (cid, lesson_id, completed_at) VALUES (?, ?, ?)').bind(cid, lessonId, now()).run();
  // A failed test takes the lesson back off as done, except for visiting controllers, who may mark it done without the test
  else if (
    !(await db().prepare("SELECT 1 FROM test_attempts WHERE cid = ? AND lesson_id = ? AND passed = 1 AND preview = 0").bind(cid, lessonId).first()) &&
    !(await db().prepare("SELECT 1 FROM users WHERE cid = ? AND role_ext = 'visiting'").bind(cid).first())
  )
    await db().prepare('DELETE FROM progress WHERE cid = ? AND lesson_id = ?').bind(cid, lessonId).run();
}

/** Hand in attempts whose time is up, with the answers saved so far. */
export async function closeExpired(rows: AttemptRow[], pass: number) {
  const t = now();
  let changed = false;
  for (const a of rows) if (a.status === 'open' && a.due_at && t > a.due_at + GRACE) (await finish(a, undefined, pass), (changed = true));
  return changed;
}

export const passed = (quiz: { pass: number }, a: { score: number | null; total: number; status: string }) =>
  a.status === 'marked' && a.score !== null && (a.total ? (a.score / a.total) * 100 : 100) >= quiz.pass;

export async function attemptsFor(cid: number, lessonId: number, blockId: string, preview: boolean) {
  const { results } = await db()
    .prepare('SELECT * FROM test_attempts WHERE cid = ? AND lesson_id = ? AND block_id = ? AND preview = ? ORDER BY id')
    .bind(cid, lessonId, blockId, preview ? 1 : 0)
    .all<AttemptRow>();
  return results;
}

export async function extraAttempts(cid: number, lessonId: number, blockId: string) {
  const r = await db().prepare('SELECT extra FROM test_grants WHERE cid = ? AND lesson_id = ? AND block_id = ?').bind(cid, lessonId, blockId).first<{ extra: number }>();
  return r?.extra ?? 0;
}

export function checkSave(a: AttemptRow | null, u: User) {
  if (!a || a.cid !== u.cid) throw err('Attempt not found.', 404);
  if (a.status !== 'open') throw err('This attempt has already been handed in.');
  if (a.due_at && now() > a.due_at + GRACE) throw err('Time is up. Your saved answers have been handed in.');
}

export function cleanAnswers(qs: Question[], x: unknown): Answer[] {
  const list = Array.isArray(x) ? x : [];
  if (JSON.stringify(list).length > 200_000) throw err('Your answers are too long to save.');
  return qs.map((q, k) => {
    const v = list[k];
    if (v === null || v === undefined) return null;
    if (q.t === 'short' || q.t === 'numerical' || q.t === 'essay') return String(v).slice(0, q.t === 'essay' ? 60000 : 500);
    if (!Array.isArray(v)) return null;
    return v.slice(0, 80).map((e) => (e === null ? null : typeof e === 'number' && Number.isFinite(e) ? e : String(e).slice(0, 500)));
  });
}

/**
 * An attempt as the student sees it. `reveal` adds the right answers and explanations (practice
 * quizzes, and markers). Markers also get the notes for essays.
 */
export function attemptView(a: AttemptRow, opts: { reveal: boolean; marker?: boolean }) {
  const qs = parse<Question[]>(a.questions, []);
  const done = a.status !== 'open';
  const marks = parse<(number | null)[]>(a.marks, []);
  return {
    id: a.id,
    status: a.status,
    mode: a.mode,
    seed: a.id,
    dueAt: a.due_at,
    startedAt: a.started_at,
    submittedAt: a.submitted_at,
    markedAt: a.marked_at,
    score: a.score,
    total: a.total,
    questions: qs.map((q) => forStudent(q, docHtml)),
    answers: parse<Answer[]>(a.answers, []),
    marks: done ? marks : [],
    comments: done ? parse<string[]>(a.comments, []) : [],
    right: done && opts.reveal ? qs.map((q) => rightAnswer(q)) : null,
    explain: done && opts.reveal ? qs.map((q) => q.explain) : null,
    graderInfo: opts.marker ? qs.map((q) => (q.t === 'essay' ? q.graderInfo : '')) : null,
    unanswered: qs.filter((q, k) => !answered(q, parse<Answer[]>(a.answers, [])[k] ?? null)).length,
  };
}

/** Marking tests is for training staff only. */
export const markerOk = (u: User) => u.role === 'staff' || u.role === 'examiner';
