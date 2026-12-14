# Echo Sierra

ATC training for Sweden FIR on VATSIM. A VATSIM Scandinavia project.

This repository is the website: public pages, the **Courses** section that replaces Moodle (log in with VATSIM, lessons, quizzes, simulator exercises), and a copy of the browser radar simulator under `/sim/`. The simulator's own code lives in the `echo-sierra-sim` repository.

## Courses (the Moodle replacement)

Everything here is behind "Log in with VATSIM".

**Training staff**
- **Edit courses** (`/admin/courses/`): create courses, each for one training (S1, S2, T2 APS, …) or for everyone. Organise each course into sections and subsections, and add lessons to them; move things with the arrows and the section menu next to each lesson.
- **Lesson editor**: build a lesson from blocks: text, note box, image, video (YouTube or Vimeo), quiz, simulator exercise and booking calendar (mentors and staff add sessions on the lesson page; students sign up until the places are taken). Changes save themselves as a draft every few seconds. Students see nothing until you press **Publish**, and keep seeing the last published version while you work on the next. **Preview** shows the draft as a student would see it. Every published version is kept and can be restored.
- **People** (`/admin/people/`): everyone who has logged in. Set each person's role (student, mentor, training staff) and, for students, their training. The training decides which courses a student sees.

**Students** see the courses for their own training plus the ones for everyone. They can mark lessons as done, and take quizzes as often as they like; their results are saved. Simulator exercises open the radar simulator in a new tab. None of this counts as a session with a mentor.

**Mentors** can read every course.

The CIDs in `ADMIN_CIDS` (in `cloudflare.config.ts`) are always training staff, so someone can get in the first time.

## Go live on Cloudflare (once)

The site needs a small server for logins and the database, so it runs on Cloudflare Workers instead of GitHub Pages. Expect about $5 a month for the Workers Paid plan; the free plan may be enough to start with.

1. **Code on GitHub.** Put this folder in a GitHub repository, on the `main` branch.
2. **Cloudflare account.** Sign up at dash.cloudflare.com, ideally with an account VATSCA owns or shares. Open **Workers & Pages** once so Cloudflare sets up your `workers.dev` address. Copy your **Account ID** (shown on the account home page, or in the address bar).
3. **API token.** **My Profile → API Tokens → Create Token**, template **Edit Cloudflare Workers**. Make sure it includes **D1: Edit** (add it if not). Copy the token.
4. **GitHub settings.** In the repository: **Settings → Secrets and variables → Actions**.
   - Secret: `CLOUDFLARE_API_TOKEN`.
   - The account id is already in `.github/workflows/deploy.yml`. `VATSIM_AUTH_URL` defaults to VATSIM's test system, so it can stay unset while testing.
5. **First deploy.** **Actions → Deploy to Cloudflare → Run workflow**. The log ends with the site's address, like `https://echo-sierra.<name>.workers.dev`. The site works, but the login button is greyed out until step 6.
6. **VATSIM test login.** On `https://auth-dev.vatsim.net`, create an organisation and an OAuth client, with redirect URL `https://<your site address>/auth/callback`. Add its id as the variable `VATSIM_CLIENT_ID` and its secret as the secret `VATSIM_CLIENT_SECRET`, then run the workflow again. Log in with one of VATSIM's development test accounts. Your real CID doesn't exist there, so to get staff rights while testing, add the test account's CID to the variable `ADMIN_CIDS`, for example `1584282,10000010`.
7. **Real VATSIM login.** VATSCA's director registers a client on `https://auth.vatsim.net` (or adds one to VATSCA's existing organisation). Swap in its id and secret and set `VATSIM_AUTH_URL` to `https://auth.vatsim.net`. Run the workflow again.
8. **Your own domain (later).** Add it to the Worker in the Cloudflare dashboard and update the VATSIM redirect URL.

**Temporary test login on the real site.** Until the VATSIM client exists, add a GitHub secret `TEST_LOGIN_KEY` with a long password (at least 6 characters) and run the deploy again. The login page then shows a **Test login** that asks for that key and lets you log in as made-up staff, mentors and students. Delete the secret and redeploy to switch it off; do that before real students use the site.

The database sets itself up on the first visit after each deploy; there are no database commands to run. Backups: Cloudflare's D1 "Time Travel" can restore the database to an earlier point (7 days on the free plan, 30 on the paid plan).

## Edit public text without touching code

These can be edited directly on github.com (open the file, click the pencil icon, then "Commit changes"). The site redeploys itself in a minute or two.

| What | File |
|---|---|
| FAQ: one file per question | `src/content/faq/*.md` (`order` sets the position) |
| Team list | `src/data/team.json` |
| Training path (S1 → C1), also the list of trainings for courses | `src/data/path.json` |
| Contact email, Discord, wiki links | `src/lib.ts` |
| Home page sections and copy | `src/pages/index.astro` |
| "Get Started" guide (steps and deadlines) | `src/pages/get-started.astro` |
| Dashboard and booking calendar (prototype) | `src/pages/dashboard.astro` |

Lesson content is not in the code: it's written in the lesson editor and stored in the database.

## Importing from Moodle

On the site: **Edit courses → Import courses**, choose the Moodle course backup (.mbz). The site reads it in the browser and shows its top-level sections; untick any you don't want (sections called Archive, WIP or Theory Tests start unticked), set the title and training, and press Import. You get one course with the same sections, subsections and pages (Moodle "lessons" too), with their images. Quizzes and books are not imported. Images that lived on other websites become links marked "[Image: …]"; re-upload them in the editor. Lessons arrive as drafts unless you tick "Publish the lessons straight away".

The converter is `src/lib/moodle.ts`. A command-line version is in `tools/moodle/`; it makes an Echo Sierra course file (.zip) that the same Import button accepts.

## Run it on your own computer

Install [Node.js](https://nodejs.org) 22 or newer, then:

```sh
npm install
npm run dev:test
```

Open http://localhost:4321 and go to **Courses**. `dev:test` adds a **Test login** to the login page with made-up staff, mentor and student accounts, so you can try everything without VATSIM. Local data is kept in `.cloudflare/state`; delete that folder to start over. Plain `npm run dev` has no test login.

## How it's built

- [Astro](https://astro.build) with the Cloudflare adapter. Public pages are built ahead of time; pages with `export const prerender = false` (login, courses, editor, admin, API) run on Cloudflare Workers.
- **Database**: Cloudflare D1 (SQLite), binding `DB`. Schema and upgrades are in `src/server/db.ts`.
- **Images** uploaded in lessons: Workers KV, binding `LESSON_MEDIA` (free plan, up to 10 MB per image), served to logged-in users at `/media/…`.
- **Login**: VATSIM Connect (OAuth 2), `src/server/vatsim.ts`. Sessions are random ids in an HttpOnly cookie, `src/server/auth.ts`.
- **Lesson editor**: text blocks use a what-you-see-is-what-you-get editor (Tiptap) with a word-processor toolbar. Text is saved as Tiptap JSON, cleaned on save (`src/lib/richtext.ts`) and turned into HTML on the server. Older lessons saved as Markdown still open. Blocks and the Markdown rendering: `src/server/blocks.ts`. Raw HTML in lessons is shown as text, not run.
- Settings and bindings: `cloudflare.config.ts`. Deploys: `.github/workflows/deploy.yml`, using Cloudflare's `cf` CLI.
- **Simulator**: a built copy in `public/sim/`. To update it, run `npm run build` in `echo-sierra-sim` and copy its `dist/` folder over `public/sim/`. Scenario ids for exercises are listed in `SCENARIOS` in `src/server/blocks.ts`.
- Fonts are self-hosted: Familjen Grotesk and Inter.

The approach chart in the hero is a fictional aerodrome (ESZZ) drawn in SVG, in `src/components/HeroChart.astro`. Its fixes, frequencies and procedures are invented.

## Privacy

The site stores each user's CID, name, rating, role, training, lesson progress and quiz answers. Before going live, add a short privacy notice saying so, and who to contact to have data removed (deleting a user in the database removes their progress too).

## Dashboard and booking calendar (prototype)

`/dashboard` is a clickable prototype. It uses sample mentors and sessions, and changes are kept only in the visitor's own browser. The bar at the top switches between the student and mentor view, and sets which training the sample student is in.

- **Students** see the times mentors have offered, filter them by training type, and can request a session only for their own training. A request stays pending until the mentor confirms or declines it.
- **Mentors** add the times they can mentor (click an empty spot in the calendar, or "Add availability"), choose which trainings each time is for, and confirm or decline requests.
- Shortcuts go to Courses, Control Center and the course page on the wiki.

The calendar is not connected to the database yet. Login, roles and the database it needs are now in place (see Courses above).
