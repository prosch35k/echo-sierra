import type { APIRoute } from 'astro';
import { lessonHidden, lockedFor } from '../../../server/courses';
import { db, now } from '../../../server/db';
import { canRead, canBook, canSeeAll, TRAININGS_SQL, type User } from '../../../server/auth';
import { parseBlocks } from '../../../server/blocks';
import { body, handle, json, need } from '../../../server/http';
import { notify, when } from '../../../server/notify';
export const prerender = false;

/**
 * Booking calendar blocks in lessons. Mentors and training staff add sessions; students who can
 * read the lesson sign up, first come first served, until the seats are taken.
 */
const PLACES = ['SweatBox', 'SweatBox-2', 'Online'];

async function checkBlock(u: User, lesson: number, block: string) {
  const row = await db()
    .prepare('SELECT l.blocks, l.published_blocks, c.training FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = ?')
    .bind(lesson)
    .first<{ blocks: string; published_blocks: string | null; training: string }>();
  if (!row || !canRead(u, row.training) || (u.role !== 'staff' && (await lessonHidden(lesson)))) throw Object.assign(new Error('Lesson not found.'), { status: 404 });
  if ((u.role === 'student' || u.role === 'visiting') && (await lockedFor(u.cid, lesson)).length) throw Object.assign(new Error('This lesson is not open yet.'), { status: 403 });
  const blocks = [...parseBlocks(row.published_blocks), ...(canSeeAll(u) ? parseBlocks(row.blocks) : [])];
  if (!blocks.some((b) => b.id === block && b.type === 'booking')) throw Object.assign(new Error('This calendar no longer exists. Reload the page.'), { status: 404 });
}

async function list(u: User, lesson: number, block: string) {
  const mentorView = canBook(u);
  const { results } = await db()
    .prepare(
      `SELECT s.id, s.mentor, coalesce(m.name, 'CID ' || s.mentor) AS mentor_name, s.start_at, s.end_at, s.place, s.seats, s.note,
        (SELECT count(*) FROM booking_signups b WHERE b.session_id = s.id) AS taken,
        EXISTS (SELECT 1 FROM booking_signups b WHERE b.session_id = s.id AND b.cid = ?3) AS mine
       FROM booking_sessions s LEFT JOIN users m ON m.cid = s.mentor
       WHERE s.lesson_id = ?1 AND s.block_id = ?2 AND s.end_at > ?4 ORDER BY s.start_at`,
    )
    .bind(lesson, block, u.cid, now())
    .all<{ id: number; mentor: number; mentor_name: string; start_at: number; end_at: number; place: string; seats: number; note: string; taken: number; mine: number }>();
  const people = new Map<number, { cid: number; name: string; training: string | null }[]>();
  if (mentorView && results.length) {
    const ids = results.map((r) => r.id);
    const { results: su } = await db()
      .prepare(
        `SELECT b.session_id, u.cid, u.name, ${TRAININGS_SQL} AS training FROM booking_signups b JOIN users u ON u.cid = b.cid
         WHERE b.session_id IN (${ids.map(() => '?').join(',')}) ORDER BY b.created_at`,
      )
      .bind(...ids)
      .all<{ session_id: number; cid: number; name: string; training: string | null }>();
    for (const s of su) people.set(s.session_id, [...(people.get(s.session_id) ?? []), { cid: s.cid, name: s.name, training: s.training }]);
  }
  return {
    me: { cid: u.cid, canAdd: mentorView, staff: u.role === 'staff' },
    places: PLACES,
    sessions: results.map((r) => ({
      ...r,
      locked: r.start_at - now() < 24 * 3600, // too late for students to cancel
      mine: Boolean(r.mine),
      canEdit: u.role === 'staff' || r.mentor === u.cid,
      people: mentorView ? (people.get(r.id) ?? []) : undefined,
    })),
  };
}

export const GET: APIRoute = ({ url, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const lesson = Number(url.searchParams.get('lesson'));
    const block = String(url.searchParams.get('block') ?? '');
    await checkBlock(u, lesson, block);
    return json(await list(u, lesson, block));
  });

export const POST: APIRoute = ({ request, locals }) =>
  handle(async () => {
    const u = need(locals.user);
    const b = await body<{
      lesson: number;
      block: string;
      action: 'add' | 'delete' | 'signup' | 'cancel' | 'remove';
      session?: number;
      cid?: number;
      start?: number;
      end?: number;
      place?: string;
      seats?: number;
      note?: string;
    }>(request);
    const lesson = Number(b.lesson);
    const block = String(b.block ?? '');
    await checkBlock(u, lesson, block);
    const d = db();
    const t = now();
    const session = async () => {
      const s = await d
        .prepare(
          `SELECT s.*, l.title AS lesson_title, l.slug AS lesson_slug, c.slug AS course_slug FROM booking_sessions s
           JOIN lessons l ON l.id = s.lesson_id JOIN courses c ON c.id = l.course_id WHERE s.id = ? AND s.lesson_id = ? AND s.block_id = ?`,
        )
        .bind(Number(b.session), lesson, block)
        .first<{ id: number; mentor: number; start_at: number; end_at: number; seats: number; place: string; lesson_title: string; lesson_slug: string; course_slug: string }>();
      if (!s) throw new Error('That session no longer exists. Reload the page.');
      return s;
    };
    type S = Awaited<ReturnType<typeof session>>;
    const link = (s: S) => `/learn/${s.course_slug}/${s.lesson_slug}/`;
    const what = (s: S) => `${s.lesson_title}, ${when(s.start_at, s.end_at)} (${s.place})`;

    switch (b.action) {
      case 'add': {
        if (!canBook(u)) throw Object.assign(new Error('Only mentors and staff can add sessions.'), { status: 403 });
        const start = Math.floor(Number(b.start));
        const end = Math.floor(Number(b.end));
        if (!start || !end || end <= start) throw new Error('The end time must be after the start time.');
        if (start < t) throw new Error('That time has already passed.');
        if (end - start > 8 * 3600) throw new Error('A session can be at most 8 hours.');
        if (start > t + 365 * 86400) throw new Error('Sessions can be added at most a year ahead.');
        const place = PLACES.includes(String(b.place)) ? String(b.place) : PLACES[0];
        const seats = Math.min(50, Math.max(1, Math.floor(Number(b.seats) || 1)));
        await d
          .prepare('INSERT INTO booking_sessions (lesson_id, block_id, mentor, start_at, end_at, place, seats, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(lesson, block, u.cid, start, end, place, seats, String(b.note ?? '').trim().slice(0, 300), t)
          .run();
        break;
      }
      case 'delete': {
        const s = await session();
        if (!(u.role === 'staff' || s.mentor === u.cid)) throw Object.assign(new Error('Only the mentor who added it, or training staff, can remove this session.'), { status: 403 });
        const { results: booked } = await d.prepare('SELECT cid FROM booking_signups WHERE session_id = ?').bind(s.id).all<{ cid: number }>();
        await d.prepare('DELETE FROM booking_sessions WHERE id = ?').bind(s.id).run();
        await notify([
          ...booked.map((x) => ({ cid: x.cid, text: `Your session was cancelled by ${u.name}: ${what(s)}. Book another time in the lesson.`, link: link(s) })),
          ...(s.mentor !== u.cid ? [{ cid: s.mentor, text: `${u.name} removed your session: ${what(s)}.`, link: link(s) }] : []),
        ]);
        break;
      }
      case 'remove': {
        const s = await session();
        if (!(u.role === 'staff' || s.mentor === u.cid)) throw Object.assign(new Error('Only the session’s mentor or training staff can do that.'), { status: 403 });
        const r = await d.prepare('DELETE FROM booking_signups WHERE session_id = ? AND cid = ?').bind(s.id, Number(b.cid)).run();
        if (r.meta.changes) await notify([{ cid: Number(b.cid), text: `${u.name} took you off the session ${what(s)}. Contact your mentor if this is a surprise.`, link: link(s) }]);
        break;
      }
      case 'signup': {
        const s = await session();
        if (s.start_at <= t) throw new Error('This session has already started.');
        // Insert only while a seat is free, in one statement so two people can't take the last seat.
        const r = await d
          .prepare(
            `INSERT OR IGNORE INTO booking_signups (session_id, cid, created_at)
             SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM booking_signups WHERE session_id = ?1) < ?4`,
          )
          .bind(s.id, u.cid, t, s.seats)
          .run();
        if (!r.meta.changes) {
          const mine = await d.prepare('SELECT 1 FROM booking_signups WHERE session_id = ? AND cid = ?').bind(s.id, u.cid).first();
          if (!mine) throw new Error('Sorry, this session just filled up.');
        } else {
          const left = s.seats - ((await d.prepare('SELECT count(*) n FROM booking_signups WHERE session_id = ?').bind(s.id).first<{ n: number }>())?.n ?? 0);
          await notify([
            { cid: s.mentor, text: `${u.name}${u.trainings.length ? ` (${u.trainings.join(', ')})` : ''} signed up for your session ${what(s)}. ${left > 0 ? `${left} place${left === 1 ? '' : 's'} left.` : 'It is now full.'}`, link: link(s) },
            { cid: u.cid, text: `You're booked: ${what(s)}.`, link: link(s) },
          ]);
        }
        break;
      }
      case 'cancel': {
        const s = await session();
        // Students can't drop out at the last minute: within 24 hours they have to contact the mentor.
        if (s.start_at - t < 24 * 3600 && !canBook(u)) throw new Error('Less than 24 hours to go: you can no longer cancel here. Contact your mentor.');
        const r = await d.prepare('DELETE FROM booking_signups WHERE session_id = ? AND cid = ?').bind(s.id, u.cid).run();
        if (r.meta.changes) await notify([{ cid: s.mentor, text: `${u.name} cancelled their place on your session ${what(s)}.`, link: link(s) }]);
        break;
      }
      default:
        throw new Error('Unknown action.');
    }
    return json(await list(u, lesson, block));
  });
