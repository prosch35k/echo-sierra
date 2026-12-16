import type { APIRoute } from 'astro';
import { db, now } from '../../../server/db';
import { body, handle, json, need } from '../../../server/http';
import { trainings } from '../../../server/trainings';
import { kindOf, parseItems, seedLists } from '../../../server/competency';
export const prerender = false;

/**
 * Student competency. Each mentor has their own list: they only see and change the students they added.
 * The checklists themselves are shared, and written by training staff.
 * GET: the checklists, the students being followed with their ticks, and people to pick from.
 * POST { action: add | remove | check | save-list }. save-list is for training staff only.
 */
const mentorOnly = (u: App.Locals['user']) => {
  const x = need(u);
  if (x.role === 'student' || x.role === 'visiting') throw Object.assign(new Error('Only mentors and training staff can use this.'), { status: 403 });
  return x;
};
const bad = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const nameSql = (col: string, alias: string) => `CASE WHEN ${col} = 0 THEN 'Former mentor' ELSE coalesce(nullif(${alias}.name, ''), 'CID ' || ${col}) END`;

async function state(me: number, staff: boolean) {
  await seedLists();
  const d = db();
  const codes = await trainings();
  const [lists, students, checks, people] = await Promise.all([
    d.prepare('SELECT training, items, updated_at FROM comp_lists').all<{ training: string; items: string; updated_at: number }>(),
    d
      .prepare(
        `SELECT s.id, s.cid, s.training, s.created_at, s.updated_at, coalesce(nullif(u.name, ''), '') AS name, ${nameSql('s.added_by', 'a')} AS added_name
         FROM comp_students s LEFT JOIN users u ON u.cid = s.cid LEFT JOIN users a ON a.cid = s.added_by
         WHERE s.added_by = ? ORDER BY s.created_at DESC`,
      )
      .bind(me)
      .all<{ id: number; cid: number; training: string; created_at: number; updated_at: number; name: string; added_name: string }>(),
    d
      .prepare(`SELECT c.student_id, c.item, c.at, ${nameSql('c.by_cid', 'b')} AS by_name FROM comp_checks c LEFT JOIN users b ON b.cid = c.by_cid
        WHERE c.student_id IN (SELECT id FROM comp_students WHERE added_by = ?)`)
      .bind(me)
      .all<{ student_id: number; item: string; at: number; by_name: string }>(),
    d.prepare("SELECT cid, coalesce(nullif(name, ''), 'CID ' || cid) AS name FROM users WHERE role = 'student' ORDER BY name").all<{ cid: number; name: string }>(),
  ]);
  // How many students each training has across all mentors, for the checklist editor
  const counts = Object.fromEntries(
    (await d.prepare('SELECT training, count(*) AS n FROM comp_students GROUP BY training').all<{ training: string; n: number }>()).results.map((r) => [r.training, r.n]),
  );
  const byStudent = new Map<number, Record<string, { at: number; by: string }>>();
  for (const c of checks.results) {
    const m = byStudent.get(c.student_id) ?? {};
    m[c.item] = { at: c.at, by: c.by_name };
    byStudent.set(c.student_id, m);
  }
  const listMap = Object.fromEntries(lists.results.map((l) => [l.training, parseItems(l.items)]));
  const v = [
    lists.results.reduce((m, l) => Math.max(m, l.updated_at), 0),
    students.results.reduce((m, s) => Math.max(m, s.updated_at), 0),
    students.results.length,
    checks.results.length,
  ].join(':');
  return {
    trainings: codes.map((code) => ({ code, kind: kindOf(code), items: listMap[code]?.length ?? 0, students: counts[code] ?? 0 })),
    lists: listMap,
    students: students.results.map((s) => ({ ...s, checks: byStudent.get(s.id) ?? {} })),
    people: people.results,
    staff,
    v,
  };
}

export const GET: APIRoute = ({ locals }) =>
  handle(async () => {
    const u = mentorOnly(locals.user);
    return json(await state(u.cid, u.role === 'staff'));
  });

export const POST: APIRoute = ({ locals, request }) =>
  handle(async () => {
    const u = mentorOnly(locals.user);
    const b = await body<any>(request);
    const d = db();
    const t = now();
    const mine = async (id: number) => {
      const row = await d.prepare('SELECT training FROM comp_students WHERE id = ? AND added_by = ?').bind(id, u.cid).first<{ training: string }>();
      if (!row) throw bad('That student is no longer on your list. Reload the page.', 404);
      return row;
    };
    const touch = (id: number) => d.prepare('UPDATE comp_students SET updated_at = ? WHERE id = ?').bind(t, id);

    if (b.action === 'add') {
      const cid = Number(b.cid);
      const training = String(b.training ?? '');
      if (!Number.isInteger(cid) || cid < 800000 || cid > 99999999) throw bad('That isn’t a VATSIM CID.');
      if (!(await trainings()).includes(training)) throw bad('Pick a training.');
      const had = await d.prepare('SELECT id FROM comp_students WHERE added_by = ? AND cid = ? AND training = ?').bind(u.cid, cid, training).first();
      if (had) throw bad(`CID ${cid} is already on your list for ${training}.`);
      await d.prepare('INSERT INTO comp_students (cid, training, added_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(cid, training, u.cid, t, t).run();
    } else if (b.action === 'remove') {
      const id = Number(b.id);
      await mine(id);
      await d.batch([d.prepare('DELETE FROM comp_checks WHERE student_id = ?').bind(id), d.prepare('DELETE FROM comp_students WHERE id = ?').bind(id)]);
    } else if (b.action === 'check') {
      const id = Number(b.id);
      const item = String(b.item ?? '').slice(0, 40);
      await mine(id);
      if (b.on) {
        await d.batch([
          d.prepare('INSERT OR IGNORE INTO comp_checks (student_id, item, by_cid, at) VALUES (?, ?, ?, ?)').bind(id, item, u.cid, t),
          touch(id),
        ]);
      } else {
        await d.batch([d.prepare('DELETE FROM comp_checks WHERE student_id = ? AND item = ?').bind(id, item), touch(id)]);
      }
    } else if (b.action === 'save-list') {
      if (u.role !== 'staff') throw bad('Only training staff can edit the checklists.', 403);
      const training = String(b.training ?? '');
      if (!(await trainings()).includes(training)) throw bad('That training no longer exists.');
      const items = parseItems(b.items);
      await d
        .prepare('INSERT INTO comp_lists (training, items, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (training) DO UPDATE SET items = excluded.items, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
        .bind(training, JSON.stringify(items), u.cid, t)
        .run();
      // Ticks for items that were taken out of the list go with them
      const keep = items.map((i) => i.id);
      await d
        .prepare(`DELETE FROM comp_checks WHERE student_id IN (SELECT id FROM comp_students WHERE training = ?) ${keep.length ? `AND item NOT IN (${keep.map(() => '?').join(',')})` : ''}`)
        .bind(training, ...keep)
        .run();
      await d.prepare('UPDATE comp_students SET updated_at = ? WHERE training = ?').bind(t, training).run();
    } else throw bad('Unknown action.');
    return json(await state(u.cid, u.role === 'staff'));
  });
