import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { canRead } from '../../../server/auth';
import { parseBlocks, type Block } from '../../../server/blocks';
import { body, handle, json, need } from '../../../server/http';
export const prerender = false;

/** Check a student's quiz answers, save the attempt, and return what was right with explanations. */
export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const b = await body<{ lesson: number; block: string; answers: (number | null)[]; draft?: boolean }>(request);
    const row = await db()
      .prepare('SELECT l.blocks, l.published_blocks, c.training FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = ?')
      .bind(Number(b.lesson))
      .first<{ blocks: string; published_blocks: string | null; training: string }>();
    const draft = Boolean(b.draft) && u.role === 'staff';
    if (!row || !canRead(u, row.training) || (!draft && row.published_blocks === null)) throw new Error('Lesson not found.');
    const quiz = parseBlocks(draft ? row.blocks : row.published_blocks).find((x) => x.id === b.block && x.type === 'quiz') as
      | Extract<Block, { type: 'quiz' }>
      | undefined;
    if (!quiz) throw new Error('This quiz has changed. Reload the page.');
    const answers = quiz.questions.map((_, i) => (Number.isInteger(b.answers?.[i]) ? (b.answers[i] as number) : null));
    const results = quiz.questions.map((q, i) => ({ correct: q.correct, chosen: answers[i], explain: q.explain }));
    const score = results.filter((r) => r.chosen === r.correct).length;
    if (!draft)
      await db()
        .prepare('INSERT INTO quiz_attempts (cid, lesson_id, block_id, score, total, answers, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(u.cid, Number(b.lesson), quiz.id, score, quiz.questions.length, JSON.stringify(answers), now())
        .run();
    return json({ score, total: quiz.questions.length, results });
  });
