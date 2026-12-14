import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { cleanBlocks } from '../../../server/blocks';
import { slugify } from '../../../server/courses';
import { TRAININGS } from '../../../server/trainings';
import { body, handle, json, need } from '../../../server/http';
export const prerender = false;

type In = { title: string; summary?: string; training?: string; position?: number; lessons: { title: string; blocks: unknown }[] };

/** Create courses and lessons from an import file (see tools/moodle). Training staff only. */
export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user, 'staff');
    const b = await body<{ format: string; courses: In[]; publish?: boolean }>(request);
    if (b.format !== 'echo-sierra-courses' || !Array.isArray(b.courses)) throw new Error('This is not an Echo Sierra course file.');
    const d = db();
    const t = now();
    const made: { id: number; title: string; lessons: number }[] = [];
    for (const c of b.courses.slice(0, 50)) {
      const title = String(c.title ?? '').trim().slice(0, 200) || 'Imported course';
      const training = TRAININGS.includes(String(c.training)) ? String(c.training) : '';
      let slug = slugify(title);
      for (let i = 2; await d.prepare('SELECT 1 FROM courses WHERE slug = ?').bind(slug).first(); i++) slug = `${slugify(title)}-${i}`;
      const row = await d
        .prepare('INSERT INTO courses (slug, title, training, summary, position, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
        .bind(slug, title, training, String(c.summary ?? '').slice(0, 1000), Number(c.position) || 0, t)
        .first<{ id: number }>();
      const used = new Set<string>();
      const stmts = [];
      for (const [i, l] of (Array.isArray(c.lessons) ? c.lessons : []).slice(0, 300).entries()) {
        const lt = String(l.title ?? '').trim().slice(0, 200) || `Lesson ${i + 1}`;
        let ls = slugify(lt);
        for (let k = 2; used.has(ls); k++) ls = `${slugify(lt)}-${k}`;
        used.add(ls);
        const blocks = JSON.stringify(cleanBlocks(l.blocks));
        stmts.push(
          d
            .prepare(
              `INSERT INTO lessons (course_id, slug, title, position, blocks, published_title, published_blocks, updated_by, updated_at, published_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(row!.id, ls, lt, i + 1, blocks, b.publish ? lt : null, b.publish ? blocks : null, u.cid, t, b.publish ? t : null),
        );
      }
      for (let i = 0; i < stmts.length; i += 50) await d.batch(stmts.slice(i, i + 50));
      made.push({ id: row!.id, title, lessons: stmts.length });
    }
    return json({ ok: true, courses: made });
  });
