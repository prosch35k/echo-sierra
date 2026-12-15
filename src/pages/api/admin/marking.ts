import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { body, handle, json, need } from '../../../server/http';
import { markerOk, markingLink, parse, passed, syncDone, type AttemptRow } from '../../../server/tests';
import { parseBlocks, type QuizBlock } from '../../../server/blocks';
import { notify } from '../../../server/notify';
import { worth, type Question } from '../../../lib/quiz';
export const prerender = false;

/**
 * Mentors and training staff: mark a handed-in test (essays, or change any automatic mark),
 * or give a student one more attempt.
 */
export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    if (!markerOk(u)) throw Object.assign(new Error('Only mentors and training staff can mark tests.'), { status: 403 });
    const b = await body<{ action: 'mark' | 'grant'; attempt: number; marks?: unknown[]; comments?: unknown[] }>(request);
    const d = db();
    const a = await d.prepare('SELECT * FROM test_attempts WHERE id = ?').bind(Number(b.attempt)).first<AttemptRow>();
    if (!a) throw Object.assign(new Error('Attempt not found.'), { status: 404 });
    const lesson = await d
      .prepare('SELECT l.title, l.slug, l.published_blocks, l.blocks, c.slug AS course FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = ?')
      .bind(a.lesson_id)
      .first<{ title: string; slug: string; published_blocks: string | null; blocks: string; course: string }>();
    const link = lesson ? `/learn/${lesson.course}/${lesson.slug}/` : '';

    if (b.action === 'grant') {
      await d
        .prepare(
          `INSERT INTO test_grants (cid, lesson_id, block_id, extra) VALUES (?, ?, ?, 1)
           ON CONFLICT(cid, lesson_id, block_id) DO UPDATE SET extra = extra + 1`,
        )
        .bind(a.cid, a.lesson_id, a.block_id)
        .run();
      await notify([{ cid: a.cid, text: `You have been given another attempt at ${lesson?.title ?? 'a test'}.`, link }]);
      return json({ ok: true });
    }

    if (a.status === 'open') throw new Error('This attempt has not been handed in yet.');
    const qs = parse<Question[]>(a.questions, []);
    const marks = qs.map((q, k) => {
      const v = b.marks?.[k];
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      return Math.round(Math.min(worth(q), Math.max(0, n)) * 100) / 100;
    });
    const missing = qs.findIndex((q, k) => q.t !== 'info' && marks[k] === null);
    if (missing >= 0) throw new Error(`Give question ${missing + 1} a mark first.`);
    const comments = qs.map((_, k) => String(b.comments?.[k] ?? '').slice(0, 4000));
    const score = Math.round(marks.reduce<number>((t, m) => t + (m ?? 0), 0) * 100) / 100;
    const first = a.status === 'submitted';
    await d
      .prepare("UPDATE test_attempts SET marks = ?, comments = ?, score = ?, status = 'marked', marked_at = ?, marked_by = ? WHERE id = ?")
      .bind(JSON.stringify(marks), JSON.stringify(comments), score, now(), u.cid, a.id)
      .run();
    // It's marked: the "needs marking" notification disappears for every staff member.
    if (first) await d.prepare('DELETE FROM notifications WHERE link = ?').bind(markingLink(a.id)).run();
    const quiz = parseBlocks(lesson?.published_blocks ?? lesson?.blocks).find((x) => x.id === a.block_id && x.type === 'quiz') as QuizBlock | undefined;
    const ok = passed({ pass: quiz?.pass ?? 0 }, { score, total: a.total, status: 'marked' });
    await d.prepare('UPDATE test_attempts SET passed = ? WHERE id = ?').bind(ok ? 1 : 0, a.id).run();
    if (!a.preview && a.mode === 'test') await syncDone(a.cid, a.lesson_id, ok);
    const pct = a.total ? Math.round((score / a.total) * 1000) / 10 : 100;
    if (!a.preview)
      await notify([
        {
          cid: a.cid,
          text: `${first ? 'Your' : 'The marks on your'} ${lesson?.title ?? 'test'} ${first ? 'has been marked' : 'have been updated'}: ${pct}%${quiz?.pass ? (ok ? ', passed' : ', not passed') : ''}.`,
          link,
        },
      ]);
    return json({ ok: true, score, passed: ok });
  });
