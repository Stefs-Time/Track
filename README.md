# Docket — daily work log

Log what you did each day, group it by **job** (a client, site or project), and copy it straight into an email, timesheet or invoice. Docket is bright, colour-coded by job, keyboard-friendly, and private: everything is stored on your own device, and nothing is sent anywhere.

It comes two ways, from the same code:

- **An installable app (PWA).** Open it from the web, click **Install app**, and it gets its own window and Start menu / dock icon, and works offline.
- **A single HTML file.** Download `Docket.html` and double-click it. There's no install, no server and no internet needed.

![Docket's Day view: a day's entries, each tagged with its job, beside the Jobs, Wishlist and Recurring lists](docs/screenshots/day.jpg)

## Features

- **Daily log.** Type what you did and press Enter. Day, Week and Month views, a 14-day activity chart, and stat tiles that open the week or month with a click.
- **Jobs.** Pick a job from the Job dropdown (or type a new one) and log several entries against it. Each entry shows its job, and the **Job view** gathers everything on a job across every day, with totals. **Copy Job** gives you an invoice-ready list.
- **Uses the whole screen.** On a PC, your lists sit on the left, the log fills the middle, and the Wishlist has its own panel on the right. Smaller screens fold neatly into fewer columns.
- **Wishlist and Recurring.** Queue things to do, or keep often-repeated tasks. Both can carry a job, and logging one (↳ or drag) carries the job onto the entry.
- **Recurring tasks on a schedule.** Tick the days a task is due (a Friday timesheet, weekday site checks) and it's offered under **Due today** at the top of today's log: one click logs it, ✕ skips it for the day.
- **Archive finished jobs.** They leave the Jobs list and the job boxes, but keep all their work. **Show archived** finds them; logging new work on one brings it back.
- **Print / PDF reports.** Print the open day, week, month or job (the button, or Ctrl+P) as a branded report in Docket's own look: totals, a By-job split, every entry by day in its job's colour, and for a job, what's still to do. Save as PDF to email it with an invoice.
- **Reports for the paperwork.** **Reports** (or `R`) pulls out any stretch of the log — last week, last month, this year or your own dates — for every job, one job, or entries with none. Print it, copy it as text, or save it as a sheet for Excel with one row per entry.
- **Two print styles.** *Branded* has Docket's navy title band and colour, best saved as a PDF. *Paper* is plain and ink-friendly, best for a printer. Docket remembers which you use.
- **Paste a whole list.** Paste several lines into the empty entry box and each becomes its own entry, on the job in the Job box. Bullets and numbering are dropped, and Undo takes the whole paste back. Works in the Wishlist and Recurring boxes too.
- **Tags.** Type `#install`, `#admin` or any `#word` in an entry. The **Tags** list counts them; click one (or a tag in an entry) for the **Tag view**: that kind of work across every job, with Copy and Print. Reports filter by tag too. Tags live in the entry text, so every backup, CSV and search already carries them.
- **Quick add.** Under the entry box, chips offer what you've logged on two or more days in the last four months, on jobs still going. One tap logs it on the open day with its job; ✕ stops one being suggested. Nothing to set up.
- **Photos on entries.** The camera on an entry takes or picks photos (up to 10 an entry), shrunk to 1600 px and kept on the device in IndexedDB. Thumbnails sit under the entry; the viewer steps through, saves a copy or removes one (with Undo). Export JSON includes the photos; auto-backup writes each once to a `photos` folder.
- **Reminders.** Turn on **Remind me at** under Recurring: on days a recurring task is due, Docket nudges you at that time — a system notification when it's in the background, a message when you're looking. Docket has no server, so this only works **while Docket is open** (a tab, minimised, or the installed app).
- **Docket at a glance.** The ✦ button opens a short, designed overview of every feature and the roadmap. **Download PDF** saves it to keep, print or send to a client or colleague. See [docs/ROADMAP.md](docs/ROADMAP.md).
- **Search everything.** `/` or Ctrl+K finds any entry, job, wishlist or recurring item — by words, job or date — and jumps straight to it.
- **Reorder anywhere.** Drag entries up or down in the Day, Week or Job view, or use ↑ ↓ on the keyboard; touch screens get ▲ ▼ buttons. Copies and exports follow your order.
- **Quick add from the week.** The + on any Week card logs straight onto that day.
- **Move and edit anywhere.** Edit or delete entries from the Day, Week and Job views. Move an entry by changing its date or dragging it onto another day. Link anything to a job by dropping it on that job.
- **A colour per job.** Each job's colour runs through its pills, entries, calendar bars and Job view, so you can tell work apart at a glance. Click a job's dot to change it.
- **Month calendar.** Each day is shaded in its busiest job's colour, deeper the busier it was, with the day's jobs named and a bar showing how the day split.
- **A calm week.** Days with work show as cards; empty days fold to a slim row, so the week reads at a glance.
- **A professional, corporate look.** A navy application bar, white panels on a cool grey canvas, hairline borders and one corporate-blue accent. Each view has a clear page header: where you are, a ‹ Today › date navigator, and one primary action with the rest as secondary buttons. Light and dark modes: Docket follows your device until you pick one with the sun/moon switch in the top bar, and remembers your choice. Printed reports and the PDF overview stay on white paper either way.
- **Copy to clipboard.** Copy the open day, week, month or job as a dated bulleted list, or just the lines.
- **Undo** for deletes, moves, links, archiving, skips, imports and **Clear data** — the button, or Ctrl+Z for a minute afterwards.
- **Import and export.** JSON is the exact backup, photos included. CSV opens in Excel and carries everything except photos, including jobs, archived jobs and recurring schedules. See [docs/DATA-FORMAT.md](docs/DATA-FORMAT.md).
- **Backup reminder.** Shows when you last exported, and nudges you when it's been a while and the log has changed.
- **Automatic backup to a folder** (Chrome and Edge on a computer). Pick a folder once and every change is saved there as a dated JSON backup, keeping the newest 30. Photos go in a `photos` folder beside them, each written once.
- **Keyboard shortcuts.** `/` search, `←` `→` move, `T` today, `D` `W` `M` views, `N` new entry, `J` job, `C` copy, `R` reports, `Ctrl+P` print a report, `Ctrl+Z` undo, `Esc` leave a box, `?` guide.
- **Built-in guide.** It opens on first use, and the **?** button brings it back. Every control explains itself on hover or keyboard focus.

| Job view | Month view | On a phone | A printed weekly report |
|---|---|---|---|
| ![Job view](docs/screenshots/job.jpg) | ![Month view](docs/screenshots/month.jpg) | ![Phone layout](docs/screenshots/phone.jpg) | ![Weekly report, as printed](docs/screenshots/report.jpg) |

## Your data

- Docket saves to the browser's local storage as you type. Photos, which are too big for it, go in the browser's IndexedDB on the same device. There's no account and no cloud copy.
- Data belongs to **one browser on one device**. The installed app and the standalone file each keep their own. To move between them, or to a new computer, use **Export JSON** in one and **Import JSON** in the other.
- Clearing the browser's site data erases the log, so keep backups. In Chrome and Edge on a computer, **Back up automatically to a folder** does it for you: pick a folder once (OneDrive or Dropbox gives you an off-computer copy) and Docket writes `docket-backup-YYYY-MM-DD.json` there after every change, keeping the newest 30. Elsewhere, use **Export JSON** now and then. The **Backup & data** section shows when you last exported and reminds you when it's been two weeks and the log has changed.
- Docket asks the browser to keep its storage **persistent**, so it isn't cleared to free space.
- **CSV exports are safe to open in Excel:** text that would run as a formula (starting `=`, `+`, `-` or `@`) is written with a leading apostrophe, which import removes again.
- **Left open overnight?** Today moves on to the new date by itself.
- **Clear data…** (under Backup & data) wipes chosen parts so you can start fresh or re-import a backup cleanly. It offers to export first, and Undo is there afterwards.
- Data from earlier versions, including from when the app was called Track, loads unchanged.
- **Two tabs open?** They stay in step: a change in one shows up in the other, so neither overwrites the other's work.
- **Storage blocked** (some private windows, site data turned off)? Docket still works, marks itself **Not saved**, and tells you to export before closing.
- **Damaged data**, from a hand-edited file for example, is repaired on load rather than breaking the app. The original is kept under a `.before-repair` key. See [docs/DATA-FORMAT.md](docs/DATA-FORMAT.md).
- **Photos take space.** Each is about 150–400 KB after shrinking. A JSON backup with photos grows accordingly (imports accept up to 250 MB). To restore an auto-backup folder with photos, choose the backup file **and** the files in its `photos` folder together in **Import JSON**.
- **Undo is safe:** it only works while nothing has changed since, so it can never throw away newer work.

## Accessibility

Docket is built to WCAG 2.1 AA. An automated axe-core check covers every view and dialog on light and dark systems on every test run. Everything works from the keyboard: shortcuts, Tab to any control, and ↑ ↓ to reorder. The first Tab offers **Skip to the log**, past the side panel. Every action that needs a drag or a hover has a non-drag, non-hover route, and touch screens get always-visible buttons in place of hover ones. Every control is at least 24 × 24 px (WCAG 2.2 target size) and the layout works down to 320 px wide without sideways scrolling; both are checked on every test run.

## Development

Requires **Node.js 22.9 or newer** (see `.nvmrc`; Node 20 is end-of-life).

```bash
npm install
npx playwright install chromium   # once per machine: the browser the tests drive
npm run dev                       # rebuilds on change and serves http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Builds, then rebuilds whenever `src/` changes and restarts the server when `server.js` does |
| `npm run build` | Writes `dist/` (the served page, the standalone `Docket.html`, precompressed copies) |
| `npm start` | Builds, then runs the production server |
| `npm test` | Builds, then runs every Playwright suite: features, user journeys, accessibility, the server |
| `npm run check` | ESLint plus syntax checks of the browser scripts |
| `npm run screenshots` | Regenerates the images in `docs/screenshots/` |
| `npm run overview` | Re-makes the Docket at a glance PDF (`src/overview/`) from its pages in the app |
| `npm run icons` | Renders the PNG app icons from `src/icons/icon.svg` |

Local settings go in an optional `.env` (copy `.env.example`); the server reads it on start.

### How it's put together

```
src/
  index.html             page markup, including the built-in guide
  styles.css             all styles: design tokens, components, print
  app.js                 all behaviour (plain JS, no framework, no runtime deps)
  sw.js                  service worker (offline support)
  manifest.webmanifest   PWA manifest
  icons/                 app icons (icon.svg is the source)
  overview/              Docket at a glance as a PDF, made by `npm run overview`
scripts/
  build.js               inlines CSS + JS into one file, precompresses → dist/
  dev.js                 build-watch + server, cross-platform
  screenshots.js         regenerates docs/screenshots/
  overview.js            prints Docket at a glance to src/overview/
  overview-source.js     what the overview PDF is made from, and its hash
  icons.js               renders the PNG icons from icons/icon.svg
tests/                   Playwright suites (see docs/ARCHITECTURE.md for what each covers)
docs/
  ARCHITECTURE.md        how the code fits together, and the rules every change follows
  DATA-FORMAT.md         the JSON and CSV formats, storage keys, validation
  ROADMAP.md             what's planned next
  screenshots/           images used in this README
.github/workflows/       CI on every push and pull request; Release on version tags
server.js                Express server for hosting the app
railway.json             Railway build, start and health-check settings
playwright.config.js     test runner settings
eslint.config.js         lint rules
CHANGELOG.md             what changed in each version
```

The code is split into separate files to make it easy to work on. `npm run build` inlines it back into one self-contained page, which is what keeps the double-click download working. The build writes `dist/index.html` (served by the server) and `dist/Docket.html` (the standalone download). `dist/` is generated output and isn't committed.

**Before changing the code, read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).** It covers the render cycle, the storage guards, drag-and-drop, undo, and the rules every change follows.

## Deploying to Railway

Docket needs no database. All data stays in each user's browser, so the server only hands out static files. That keeps hosting cheap and means there's no user data to secure. The trade-off is no automatic sync between devices; JSON export/import covers moving data.

1. Create a Railway project from this GitHub repo.
2. Railway reads `railway.json`, which sets:
   - **Build command:** `npm run build`
   - **Start command:** `npm start`
   - **Health check:** `/healthz`
3. Generate a domain under **Settings → Networking**. Railway serves it over HTTPS, which installing the app requires.

**Environment variables**

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on. Railway sets this for you. |
| `HOST` | `0.0.0.0` | Interface to bind. |

On Railway, set these in the service's **Variables** if you need to change them. Locally, put them in a `.env` file (see `.env.example`), which the server reads on start; variables already set in the environment always win. There are no secrets to configure.

**Endpoints**

| Path | |
|---|---|
| `/` | The app |
| `/download` | The standalone `Docket.html`, as a download |
| `/healthz` | `{"status":"ok","version":"…"}` for health checks |

The build precompresses the page (brotli and gzip), so it downloads at about a fifth of its size. The server sends a strict Content-Security-Policy that allows only the page's own script, by its hash. It also sends anti-framing, `nosniff` and referrer headers, and HSTS over HTTPS. The page and service worker are served `no-cache`, so a new deploy reaches users on their next launch.

## Releasing

1. Bump `version` in `package.json` (then `npm install --package-lock-only` to match the lockfile) and add a section to `CHANGELOG.md`.
2. Run `npm run overview` (the overview's cover shows the version, so a test fails until it is re-made). If the look changed, run `npm run screenshots` too.
3. Commit, then tag and push the same version: `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. The **Release** workflow checks the tag matches `package.json`, runs the tests, and publishes a GitHub Release with `Docket.html` and `Docket-Overview.pdf` attached, ready to download.

**CI** runs on every push and pull request: a dependency audit of what ships (`npm audit --omit=dev`, failing on high severity), lint, then the full test suite. Each run uploads the built `Docket.html`, and the test report when something fails. CI and Release run on a pinned `ubuntu-24.04`, because a new `ubuntu-latest` image can arrive before Playwright supports it.
