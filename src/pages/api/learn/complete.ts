import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { canRead } from '../../../server/auth';
import { lessonHidden, lockedFor } from '../../../server/courses';
import { parseBlocks } from '../../../server/blocks';
import { body, handle, json, need } from '../../../server/http';
export const prerender = false;

/** Mark a lesson as done (or not done) for the logged-in user. */
export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const { lesson, done } = await body<{ lesson: number; done: boolean }>(request);
    const row = await db()
      .prepare('SELECT c.training, l.published_blocks AS blocks FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = ? AND l.published_blocks IS NOT NULL')
      .bind(Number(lesson))
      .first<{ training: string; blocks: string }>();
    if (!row || !canRead(u, row.training) || (u.role !== 'staff' && (await lessonHidden(Number(lesson))))) throw new Error('Lesson not found.');
    // Lessons with a test are marked done by passing the test, not by hand.
    if (u.role !== 'visiting' && parseBlocks(row.blocks).some((b) => b.type === 'quiz' && (b as any).mode === 'test')) throw new Error('This lesson is done when you pass its test.');
    if (done && (u.role === 'student' || u.role === 'visiting') && (await lockedFor(u.cid, Number(lesson))).length) throw new Error('This lesson is not open yet.');
    if (done) await db().prepare('INSERT OR REPLACE INTO progress (cid, lesson_id, completed_at) VALUES (?, ?, ?)').bind(u.cid, Number(lesson), now()).run();
    else await db().prepare('DELETE FROM progress WHERE cid = ? AND lesson_id = ?').bind(u.cid, Number(lesson)).run();
    return json({ ok: true });
  });
