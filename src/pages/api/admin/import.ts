import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { cleanBlocks } from '../../../server/blocks';
import { slugify } from '../../../server/courses';
import { trainings } from '../../../server/trainings';
import { body, handle, json, need } from '../../../server/http';
export const prerender = false;

/** hidden: it was hidden in Moodle, so it's imported hidden from students and mentors. */
type LessonIn = { type?: 'lesson'; title: string; blocks: unknown; hidden?: boolean };
type SectionIn = { type: 'section'; title: string; items: ItemIn[]; hidden?: boolean };
type ItemIn = LessonIn | SectionIn;
/** Version 1 files have a flat `lessons` list; version 2 a tree of sections and lessons in `items`. */
type In = { title: string; summary?: string; training?: string; position?: number; lessons?: LessonIn[]; items?: ItemIn[] };

/** Create courses and lessons from an import file (see tools/moodle). Training staff only. */
export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user, 'staff');
    const b = await body<{ format: string; courses: In[]; publish?: boolean }>(request);
    if (b.format !== 'echo-sierra-courses' || !Array.isArray(b.courses)) throw new Error('This is not an Echo Sierra course file.');
    const d = db();
    const TRAININGS = await trainings();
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
      const stmts: D1PreparedStatement[] = [];
      const sizes: number[] = [];
      let count = 0;
      const addLesson = (l: LessonIn, sectionId: number | null, pos: number) => {
        const lt = String(l.title ?? '').trim().slice(0, 200) || `Lesson ${count + 1}`;
        let ls = slugify(lt);
        for (let k = 2; used.has(ls); k++) ls = `${slugify(lt)}-${k}`;
        used.add(ls);
        const blocks = JSON.stringify(cleanBlocks(l.blocks));
        const pub = Boolean(b.publish);
        count++;
        sizes.push(blocks.length * (pub ? 2 : 1));
        stmts.push(
          d
            .prepare(
              `INSERT INTO lessons (course_id, section_id, slug, title, position, blocks, published_title, published_blocks, updated_by, updated_at, published_at, hidden)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(row!.id, sectionId, ls, lt, pos, blocks, pub ? lt : null, pub ? blocks : null, u.cid, t, pub ? t : null, l.hidden ? 1 : 0),
        );
      };
      const addItems = async (items: ItemIn[], sectionId: number | null, depth: number) => {
        for (const [i, it] of items.slice(0, 300).entries()) {
          if (count >= 500) return;
          if (it.type === 'section' && depth < 3) {
            const sec = await d
              .prepare('INSERT INTO sections (course_id, parent_id, title, position, hidden) VALUES (?, ?, ?, ?, ?) RETURNING id')
              .bind(row!.id, sectionId, String(it.title ?? '').trim().slice(0, 200) || 'Section', i + 1, (it as SectionIn).hidden ? 1 : 0)
              .first<{ id: number }>();
            await addItems(Array.isArray(it.items) ? it.items : [], sec!.id, depth + 1);
          } else if (it.type !== 'section') addLesson(it as LessonIn, sectionId, i + 1);
        }
      };
      await addItems(Array.isArray(c.items) ? c.items : Array.isArray(c.lessons) ? c.lessons : [], null, 0);
      // Send the lessons in batches small enough for the database (tests with question pools can be large).
      let batch: D1PreparedStatement[] = [];
      let bytes = 0;
      for (const [k, st] of stmts.entries()) {
        batch.push(st);
        bytes += sizes[k];
        if (batch.length >= 50 || bytes > 1_500_000) {
          await d.batch(batch);
          batch = [];
          bytes = 0;
        }
      }
      if (batch.length) await d.batch(batch);
      made.push({ id: row!.id, title, lessons: count });
    }
    return json({ ok: true, courses: made });
  });
