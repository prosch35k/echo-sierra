import type { APIRoute } from 'astro';
import { db, now } from '../../../../server/db';
import { cleanBlocks } from '../../../../server/blocks';
import { slugify } from '../../../../server/courses';
import { body, handle, json, need } from '../../../../server/http';
export const prerender = false;

type Row = { id: number; course_id: number; title: string; blocks: string; slug: string };
async function lesson(id: unknown) {
  const l = await db().prepare('SELECT id, course_id, title, blocks, slug FROM lessons WHERE id = ?').bind(Number(id)).first<Row>();
  if (!l) throw Object.assign(new Error('Lesson not found.'), { status: 404 });
  return l;
}

/** Save the draft (title, address and blocks). Students don't see it until it's published. */
export const PUT: APIRoute = ({ params, request, locals }) =>
  handle(async () => {
    const u = need(locals.user, 'staff');
    const l = await lesson(params.id);
    const b = await body<{ title: string; slug?: string; blocks: unknown }>(request);
    const title = String(b.title ?? '').trim().slice(0, 200) || 'Untitled lesson';
    const blocks = cleanBlocks(b.blocks);
    let slug = l.slug;
    if (b.slug !== undefined && slugify(String(b.slug)) !== l.slug) {
      slug = slugify(String(b.slug));
      const taken = await db().prepare('SELECT 1 FROM lessons WHERE course_id = ? AND slug = ? AND id != ?').bind(l.course_id, slug, l.id).first();
      if (taken) throw new Error(`Another lesson in this course already uses the address “${slug}”.`);
    }
    const t = now();
    await db()
      .prepare('UPDATE lessons SET title = ?, slug = ?, blocks = ?, updated_by = ?, updated_at = ? WHERE id = ?')
      .bind(title, slug, JSON.stringify(blocks), u.cid, t, l.id)
      .run();
    return json({ ok: true, slug, updated_at: t });
  });

/** publish / unpublish / restore an earlier version into the draft. */
export const POST: APIRoute = ({ params, request, locals }) =>
  handle(async () => {
    const u = need(locals.user, 'staff');
    const l = await lesson(params.id);
    const b = await body<{ action: string; revision?: number }>(request);
    const t = now();
    if (b.action === 'publish') {
      // Check the saved draft once more before students can see it.
      const blocks = JSON.stringify(cleanBlocks(JSON.parse(l.blocks)));
      await db().batch([
        db().prepare('UPDATE lessons SET published_title = title, published_blocks = ?, published_at = ? WHERE id = ?').bind(blocks, t, l.id),
        db().prepare('INSERT INTO revisions (lesson_id, title, blocks, cid, created_at) VALUES (?, ?, ?, ?, ?)').bind(l.id, l.title, blocks, u.cid, t),
      ]);
      return json({ ok: true, published_at: t });
    }
    if (b.action === 'unpublish') {
      await db().prepare('UPDATE lessons SET published_title = NULL, published_blocks = NULL, published_at = NULL WHERE id = ?').bind(l.id).run();
      return json({ ok: true });
    }
    if (b.action === 'restore') {
      const r = await db()
        .prepare('SELECT title, blocks FROM revisions WHERE id = ? AND lesson_id = ?')
        .bind(Number(b.revision), l.id)
        .first<{ title: string; blocks: string }>();
      if (!r) throw new Error('That version was not found.');
      await db().prepare('UPDATE lessons SET title = ?, blocks = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(r.title, r.blocks, u.cid, t, l.id).run();
      return json({ ok: true, title: r.title, blocks: JSON.parse(r.blocks) });
    }
    throw new Error('Unknown action.');
  });

/** Delete the lesson, its history and students' progress on it. */
export const DELETE: APIRoute = ({ params, locals }) =>
  handle(async () => {
    need(locals.user, 'staff');
    const l = await lesson(params.id);
    await db().prepare('DELETE FROM lessons WHERE id = ?').bind(l.id).run();
    return json({ ok: true, course: l.course_id });
  });
