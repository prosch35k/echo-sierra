# Echo Sierra

The Swedish ATC theory for VATSIM, with simulator exercises built into the lessons. A VATSIM Scandinavia project for Sweden FIR.

Live at https://echo-sierra.prosch350.workers.dev. Found a bug or have an idea? [Open an issue](https://github.com/prosch35k/echo-sierra/issues/new).

This repository is the website. The browser radar simulator has its own repository, `echo-sierra-sim`; a built copy lives in `public/sim/`.

## What's in it

- **Public pages**: home, Get Started guide, the draft Norrvik airspace.
- **Courses** (replaces Moodle): log in with VATSIM, read lessons, mark them done, take practice quizzes and tests, book sessions with mentors.
- **Tests**: limited attempts, time limit, pass mark, answers saved as you go. All Moodle question types work, including essays (marked by a mentor) and drag and drop.
- **Staff tools**: course and lesson editor, Moodle import, people and trainings, marking, an amendment record per course.
- Light and dark mode.

Exercises and quizzes here are practice: they don't count as training sessions with a mentor.

## Who can do what

| | Students | Mentors | Training staff |
|---|---|---|---|
| Read courses | For their trainings, plus "For everyone" | All | All |
| Take quizzes and tests | ✓ | ✓ | ✓ |
| Add sessions to booking calendars | | ✓ | ✓ |
| Mark tests (`/admin/marking/`) | | ✓ | ✓ |
| Edit courses, lessons, people, trainings | | | ✓ |

Roles and trainings are set on **Access** (`/admin/access/`). Give a student a training with the **+** next to their name, like a Discord role; they can have several. You can add people by CID before they've logged in. The list of trainings is edited on **Training categories** (`/admin/trainings/`).

CIDs in `ADMIN_CIDS` (`cloudflare.config.ts`, or the GitHub variable) are always training staff, so someone can get in the first time.

## Writing courses

Everything is done on the site; lesson content is stored in the database, not in this repository.

- **Edit courses**: sections, subsections and lessons, moved by dragging. Each course has an amendment record on the right for noting changes.
- **Lesson editor**: blocks of text, note box, image, video, quiz or test, simulator exercise and booking calendar. Drafts save themselves; students see nothing until you **Publish**, and every published version can be restored.
- **Quiz or test block**: a *practice quiz* (retake any time, answers shown) or a *test* (attempts, time limit, pass mark, marked). Random questions can be drawn from question pools, a different one per attempt.

### Importing from Moodle

**Edit courses → + New course → Import from .mbz file.** The backup is read in the browser: pick the sections to bring over and press Import. You get one course with the same sections, subsections, pages and images. Quizzes become tests with their questions, settings and random-question pools. Anything hidden in Moodle is imported hidden from students and mentors (the eye in Edit courses). Books are not imported, and images hosted on other websites become links marked "[Image: …]".

Converter: `src/lib/moodle.ts`. A command-line version in `tools/moodle/` makes a course file (.zip) the same Import accepts.

## Public text

Edit these on github.com (pencil icon, then "Commit changes"); the site redeploys in a minute or two.

| What | File |
|---|---|
| FAQ, one file per question | `src/content/faq/*.md` |
| Team list | `src/data/team.json` |
| Training path on the home page | `src/data/path.json` |
| Email, Discord, wiki and GitHub links | `src/lib.ts` |
| Home page | `src/pages/index.astro` |
| Get Started guide | `src/pages/get-started.astro` |

## Run it locally

Needs [Node.js](https://nodejs.org) 22 or newer.

```sh
npm install
npm run dev:test
```

Open http://localhost:4321. `dev:test` adds a **Test login** with made-up staff, mentor and student accounts, so no VATSIM account is needed. Local data is in `.cloudflare/state`; delete it to start over.

## Deploying

Every push to `main` deploys to Cloudflare Workers through `.github/workflows/deploy.yml`. The database sets itself up and upgrades itself on the first request after a deploy.

GitHub settings (**Settings → Secrets and variables → Actions**):

| Name | Kind | What |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | Cloudflare token with Workers and D1 edit rights |
| `VATSIM_CLIENT_ID` | variable | VATSIM Connect client id |
| `VATSIM_CLIENT_SECRET` | secret | VATSIM Connect client secret |
| `VATSIM_AUTH_URL` | variable | `https://auth.vatsim.net` for real logins; defaults to the test system `https://auth-dev.vatsim.net` |
| `ADMIN_CIDS` | variable | Comma-separated CIDs that are always staff (default `1584282`) |
| `TEST_LOGIN_KEY` | secret | Optional. Turns on the test login on the live site, behind this key. **Remove before real students use the site.** |

The VATSIM client's redirect URL is `https://<site address>/auth/callback`.

**Still to do before real use:** register a VATSIM Connect organisation and OAuth client (with `https://<your domain>/auth/callback` as the redirect URL), switch `VATSIM_AUTH_URL`, and remove `TEST_LOGIN_KEY`.

Backups: Cloudflare D1 Time Travel restores the database to any point in the last 7 days (30 on the paid plan).

## How it's built

- [Astro](https://astro.build) on Cloudflare Workers. Public pages are built ahead of time; pages with `export const prerender = false` run on the server.
- **Database**: Cloudflare D1 (SQLite), binding `DB`. Schema and upgrades: `src/server/db.ts`.
- **Images** in lessons and questions: Workers KV, binding `LESSON_MEDIA`, served to logged-in users at `/media/…`.
- **Login**: VATSIM Connect (OAuth 2) in `src/server/vatsim.ts`; sessions in an HttpOnly cookie, `src/server/auth.ts`.
- **Lessons**: rich text is Tiptap JSON, cleaned on save (`src/lib/richtext.ts`) and rendered on the server (`src/server/blocks.ts`). Raw HTML is never run.
- **Questions and tests**: question types and marking in `src/lib/quiz.ts`; attempts, timer and marking on the server in `src/server/tests.ts`; the test page in `src/lib/testRunner.ts`; the editor in `src/lib/quizEditor.ts`.
- **Look**: colours are CSS variables in `src/styles/global.css`, with a dark set used when the device or the header switch asks for it. Fonts are self-hosted Poppins (never JetBrains Mono). Corners are rounded (8 px fields and rows, 12 to 16 px boxes) and the accent is a soft magenta.
- **Simulator**: to update `public/sim/`, run `npm run build` in `echo-sierra-sim` and copy its `dist/` over. Scenario ids for exercises are in `SCENARIOS`, `src/server/blocks.ts`.

The approach chart on the home page (ESZZ) and the Norrvik airspace are fictional.

## Privacy

The privacy notice is at `/privacy/` (`src/pages/privacy.astro`). What it promises is done in `src/server/privacy.ts`:

- **Download my data** (on the privacy page) gives a JSON file with everything stored about the person.
- **Delete my account and data** (on the privacy page) removes the account, progress, quiz and test attempts, bookings and notifications. Work done as staff or mentor stays, without their name.
- Training staff can delete a person from **Access** (open the person's progress), for requests that come in by email.
- Accounts with no login for two years are deleted automatically (`INACTIVE_DAYS`), checked now and then at login.

Set `links.privacyEmail` in `src/lib.ts` to show an email address for privacy requests. If you change what is stored, update the notice and `exportData` / `deletePerson` with it.

## Contributing

Bug reports and ideas: [GitHub issues](https://github.com/prosch35k/echo-sierra/issues). Pull requests are welcome; run `npm run dev:test` to try changes locally first.
