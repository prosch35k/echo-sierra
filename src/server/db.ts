/**
 * Database (Cloudflare D1, which is SQLite).
 *
 * The schema is created and upgraded by the site itself on the first request after a
 * deploy, so nobody has to run database commands by hand. To change it, add a new
 * entry at the end of MIGRATIONS; never edit one that has already run.
 */
import { env } from 'cloudflare:workers';
import { SEED } from './trainings';

const q = (t: string) => `'${t.replace(/'/g, "''")}'`;

export const db = () => env.DB;

const MIGRATIONS: string[] = [
  // 1: people, logins, courses, lessons, progress
  `
  CREATE TABLE users (
    cid INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    rating TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'mentor', 'staff')),
    training TEXT,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_cid ON sessions(cid);
  CREATE TABLE oauth_states (
    state TEXT PRIMARY KEY,
    next TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE courses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    training TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    blocks TEXT NOT NULL DEFAULT '[]',
    published_title TEXT,
    published_blocks TEXT,
    updated_by INTEGER,
    updated_at INTEGER NOT NULL,
    published_at INTEGER,
    UNIQUE (course_id, slug)
  );
  CREATE TABLE revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    blocks TEXT NOT NULL,
    cid INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX revisions_lesson ON revisions(lesson_id, created_at);
  CREATE TABLE progress (
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    completed_at INTEGER NOT NULL,
    PRIMARY KEY (cid, lesson_id)
  );
  CREATE TABLE quiz_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    block_id TEXT NOT NULL,
    score INTEGER NOT NULL,
    total INTEGER NOT NULL,
    answers TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX quiz_attempts_user ON quiz_attempts(cid, lesson_id);
  CREATE TABLE media (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    cid INTEGER,
    created_at INTEGER NOT NULL
  );
  `,
  // 2: wrong test-login keys, to slow down guessing
  `
  CREATE TABLE login_failures (
    ip TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX login_failures_ip ON login_failures(ip, at);
  `,
  // 3: sections and subsections inside a course
  `
  CREATE TABLE sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES sections(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sections_course ON sections(course_id);
  ALTER TABLE lessons ADD COLUMN section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL
  `,
  // 4: booking calendar blocks in lessons: sessions mentors offer, and who signed up
  `
  CREATE TABLE booking_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    block_id TEXT NOT NULL,
    mentor INTEGER NOT NULL REFERENCES users(cid),
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    place TEXT NOT NULL,
    seats INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX booking_sessions_block ON booking_sessions(lesson_id, block_id, start_at);
  CREATE TABLE booking_signups (
    session_id INTEGER NOT NULL REFERENCES booking_sessions(id) ON DELETE CASCADE,
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, cid)
  )
  `,
  // 5: notifications (bell in the header)
  `
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    text TEXT NOT NULL,
    link TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  CREATE INDEX notifications_user ON notifications(cid, created_at)
  `,
  // 6: trainings, editable by staff (they were a fixed list before), plus any already in use
  `
  CREATE TABLE trainings (
    code TEXT PRIMARY KEY,
    position INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO trainings (code, position) VALUES ${SEED.map((c, i) => `(${q(c)}, ${i + 1})`).join(', ')};
  INSERT OR IGNORE INTO trainings (code, position) SELECT DISTINCT training, 900 FROM courses WHERE training <> '';
  INSERT OR IGNORE INTO trainings (code, position) SELECT DISTINCT training, 900 FROM users WHERE training IS NOT NULL AND training <> ''
  `,
  // 7: a person can have several trainings (given on the People page), not just one.
  // users.training is no longer used; its value is copied over here.
  `
  CREATE TABLE user_trainings (
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    code TEXT NOT NULL,
    PRIMARY KEY (cid, code)
  );
  INSERT OR IGNORE INTO user_trainings (cid, code) SELECT cid, training FROM users WHERE training IS NOT NULL AND training <> ''
  `,
  // 8: training staff see every course, so they have no trainings
  `
  DELETE FROM user_trainings WHERE cid IN (SELECT cid FROM users WHERE role = 'staff')
  `,
  // 9: tests and practice quizzes: each attempt keeps the questions it was given, the answers and the marks
  `
  CREATE TABLE test_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    block_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    preview INTEGER NOT NULL DEFAULT 0,
    questions TEXT NOT NULL,
    answers TEXT NOT NULL DEFAULT '[]',
    marks TEXT NOT NULL DEFAULT '[]',
    comments TEXT NOT NULL DEFAULT '[]',
    score REAL,
    total REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'marked')),
    started_at INTEGER NOT NULL,
    due_at INTEGER,
    submitted_at INTEGER,
    marked_at INTEGER,
    marked_by INTEGER
  );
  CREATE INDEX test_attempts_who ON test_attempts(cid, lesson_id, block_id);
  CREATE INDEX test_attempts_status ON test_attempts(status, submitted_at);
  CREATE TABLE test_grants (
    cid INTEGER NOT NULL REFERENCES users(cid) ON DELETE CASCADE,
    lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    block_id TEXT NOT NULL,
    extra INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (cid, lesson_id, block_id)
  )
  `,
  // 10: amendment record per course, written by training staff
  `
  CREATE TABLE course_amendments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    made_on TEXT NOT NULL,
    text TEXT NOT NULL,
    cid INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX course_amendments_course ON course_amendments(course_id, made_on)
  `,
  // 11: lessons and sections can be hidden from students and mentors (staff still see them)
  `
  ALTER TABLE lessons ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sections ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0
  `,
  // 12: whether a marked test attempt reached the pass mark (shown on the course page)
  `
  ALTER TABLE test_attempts ADD COLUMN passed INTEGER
  `,
  // 13: conditions: a lesson or section stays locked for students until they complete these lessons (JSON list of lesson ids)
  `
  ALTER TABLE lessons ADD COLUMN requires TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE sections ADD COLUMN requires TEXT NOT NULL DEFAULT '[]'
  `,
  // 14: a to-do list shared by all training staff
  `
  CREATE TABLE staff_todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    assignee INTEGER,
    due TEXT,
    position REAL NOT NULL DEFAULT 0,
    done_at INTEGER,
    done_by INTEGER,
    created_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
  `,
  // 15: student competency: checklists per training, the students mentors follow, and the ticks
  `
  CREATE TABLE comp_lists (
    training TEXT PRIMARY KEY,
    items TEXT NOT NULL DEFAULT '[]',
    updated_by INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE comp_students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cid INTEGER NOT NULL,
    training TEXT NOT NULL,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (cid, training)
  );
  CREATE TABLE comp_checks (
    student_id INTEGER NOT NULL REFERENCES comp_students(id) ON DELETE CASCADE,
    item TEXT NOT NULL,
    by_cid INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (student_id, item)
  )
  `,
  // 16: competency lists belong to the mentor who added the student, so two mentors can follow the same student
  `
  CREATE TABLE comp_students_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cid INTEGER NOT NULL,
    training TEXT NOT NULL,
    added_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (added_by, cid, training)
  );
  INSERT INTO comp_students_new (id, cid, training, added_by, created_at, updated_at) SELECT id, cid, training, added_by, created_at, updated_at FROM comp_students;
  CREATE TABLE comp_checks_new (
    student_id INTEGER NOT NULL,
    item TEXT NOT NULL,
    by_cid INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (student_id, item)
  );
  INSERT INTO comp_checks_new SELECT student_id, item, by_cid, at FROM comp_checks;
  DROP TABLE comp_checks;
  DROP TABLE comp_students;
  ALTER TABLE comp_students_new RENAME TO comp_students;
  ALTER TABLE comp_checks_new RENAME TO comp_checks;
  CREATE INDEX comp_students_mentor ON comp_students (added_by)
  `,
  // 17: two more roles. The role column only allows student, mentor and staff, and rebuilding the users table
  // would cascade-delete everyone's progress, so the new roles live here: 'visiting' (role student) and 'examiner' (role mentor).
  `ALTER TABLE users ADD COLUMN role_ext TEXT`,
];

let ready: Promise<void> | null = null;

/** Create or upgrade the schema once per running instance. */
export function ensureSchema() {
  ready ??= (async () => {
    const d = db();
    await d.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
    const row = await d.prepare('SELECT max(version) v FROM schema_version').first<{ v: number | null }>();
    let v = row?.v ?? 0;
    while (v < MIGRATIONS.length) {
      const stmts = MIGRATIONS[v]
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => d.prepare(s));
      await d.batch([...stmts, d.prepare('INSERT INTO schema_version (version) VALUES (?)').bind(v + 1)]);
      v++;
    }
  })().catch((e) => {
    ready = null; // try again on the next request
    throw e;
  });
  return ready;
}

export const now = () => Math.floor(Date.now() / 1000);
