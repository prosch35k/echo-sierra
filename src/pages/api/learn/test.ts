import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { body, handle, json, need } from '../../../server/http';
import { docHtml } from '../../../server/blocks';
import {
  attemptView,
  attemptsFor,
  checkSave,
  cleanAnswers,
  closeExpired,
  drawQuestions,
  extraAttempts,
  finish,
  loadQuiz,
  parse,
  passed,
  type AttemptRow,
} from '../../../server/tests';
import type { Question } from '../../../lib/quiz';
import type { User } from '../../../server/auth';
export const prerender = false;

/**
 * A quiz or test in a lesson, for the student taking it.
 * GET ?lesson=&block=[&draft]: the settings, earlier attempts and any attempt in progress.
 * GET ?attempt=: one attempt, with marks once it has been handed in.
 * POST { action: start | save | submit }.
 */
async function state(u: User, lessonId: number, blockId: string, draft: boolean) {
  const { quiz, draft: preview } = await loadQuiz(u, lessonId, blockId, draft);
  let rows = await attemptsFor(u.cid, lessonId, blockId, preview);
  if (await closeExpired(rows, quiz.pass)) rows = await attemptsFor(u.cid, lessonId, blockId, preview);
  const allowed = quiz.mode === 'test' && quiz.attempts ? quiz.attempts + (await extraAttempts(u.cid, lessonId, blockId)) : 0;
  const open = rows.find((r) => r.status === 'open');
  const count = quiz.items.filter((it) => it.t !== 'info').length;
  return {
    mode: quiz.mode,
    title: quiz.title,
    intro: docHtml(quiz.intro),
    count,
    minutes: quiz.mode === 'test' ? quiz.minutes : 0,
    pass: quiz.mode === 'test' ? quiz.pass : 0,
    allowed,
    used: rows.length,
    canStart: !open && (!allowed || rows.length < allowed) && count > 0,
    open: open ? attemptView(open, { reveal: false }) : null,
    history: rows
      .filter((r) => r.status !== 'open')
      .map((r) => ({ id: r.id, status: r.status, score: r.score, total: r.total, submittedAt: r.submitted_at, passed: passed(quiz, r) }))
      .reverse(),
    preview,
  };
}

export const GET: APIRoute = ({ url, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const attempt = Number(url.searchParams.get('attempt'));
    if (attempt) {
      const a = await db().prepare('SELECT * FROM test_attempts WHERE id = ?').bind(attempt).first<AttemptRow>();
      if (!a || a.cid !== u.cid) throw Object.assign(new Error('Attempt not found.'), { status: 404 });
      const { quiz } = await loadQuiz(u, a.lesson_id, a.block_id, Boolean(a.preview));
      return json({ attempt: attemptView(a, { reveal: a.mode === 'practice' }), pass: quiz.pass, passed: passed(quiz, a) });
    }
    return json(await state(u, Number(url.searchParams.get('lesson')), String(url.searchParams.get('block') ?? ''), url.searchParams.has('draft')));
  });

export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const b = await body<{ action: 'start' | 'save' | 'submit'; lesson: number; block: string; draft?: boolean; attempt?: number; answers?: unknown }>(request);
    const lessonId = Number(b.lesson);
    const blockId = String(b.block ?? '');
    const d = db();
    if (b.action === 'start') {
      const s = await state(u, lessonId, blockId, Boolean(b.draft));
      if (s.open) return json(s);
      if (!s.canStart) throw new Error(s.allowed && s.used >= s.allowed ? 'You have used all your attempts at this test.' : 'This quiz has no questions yet.');
      const { quiz } = await loadQuiz(u, lessonId, blockId, Boolean(b.draft));
      const qs = drawQuestions(quiz);
      if (!qs.length) throw new Error('This quiz has no questions yet.');
      const t = now();
      await d
        .prepare(
          `INSERT INTO test_attempts (cid, lesson_id, block_id, mode, preview, questions, answers, total, status, started_at, due_at)
           VALUES (?, ?, ?, ?, ?, ?, '[]', 0, 'open', ?, ?)`,
        )
        .bind(u.cid, lessonId, blockId, quiz.mode, s.preview ? 1 : 0, JSON.stringify(qs), t, quiz.mode === 'test' && quiz.minutes ? t + quiz.minutes * 60 : null)
        .run();
      return json(await state(u, lessonId, blockId, Boolean(b.draft)));
    }
    const a = await d.prepare('SELECT * FROM test_attempts WHERE id = ?').bind(Number(b.attempt)).first<AttemptRow>();
    if (a && a.cid === u.cid && a.status === 'open' && a.due_at && now() > a.due_at + 60) {
      const { quiz } = await loadQuiz(u, a.lesson_id, a.block_id, Boolean(a.preview));
      await finish(a, undefined, quiz.pass);
      throw new Error('Time is up. Your saved answers have been handed in.');
    }
    checkSave(a, u);
    const answers = cleanAnswers(parse<Question[]>(a!.questions, []), b.answers);
    if (b.action === 'save') {
      await d.prepare("UPDATE test_attempts SET answers = ? WHERE id = ? AND status = 'open'").bind(JSON.stringify(answers), a!.id).run();
      return json({ ok: true, savedAt: now() });
    }
    const { quiz } = await loadQuiz(u, a!.lesson_id, a!.block_id, Boolean(a!.preview));
    await finish(a!, answers, quiz.pass);
    const done = await d.prepare('SELECT * FROM test_attempts WHERE id = ?').bind(a!.id).first<AttemptRow>();
    return json({ attempt: attemptView(done!, { reveal: done!.mode === 'practice' }), pass: quiz.pass, passed: passed(quiz, done!), state: await state(u, lessonId, blockId, Boolean(b.draft)) });
  });
