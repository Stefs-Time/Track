# How Docket is built

A guide for anyone changing the code: how the pieces fit, the rules every
change follows, and where to look for what. For the saved-data formats see
[DATA-FORMAT.md](DATA-FORMAT.md).

## The shape of it

Docket is a single-page app with **no framework and no runtime
dependencies**. It ships as one self-contained HTML file, which is what lets
the same code run three ways:

| How it runs | What serves it | Storage origin |
|---|---|---|
| Installed app (PWA) | `server.js` → `dist/index.html`, plus the service worker | the site's origin |
| In a browser tab | the same server | the site's origin |
| Double-clicked file | nothing — `file://dist/Docket.html` | `file://` |

The page is a three-column grid on PC: `.side-left` (Recent days, Jobs,
Recurring, Backup), `.main` (the views, filling the space) and `.side-right`
(the Wishlist). Under 1200px wide the Wishlist moves under `.main`, and under
860px everything stacks in one column: log, Wishlist, then the other lists.
The breakpoints live at the end of `styles.css`.

The source is split for editing and joined at build time:

```
src/index.html   markup: top bar, side panel, views, dialogs
src/styles.css   every style; design tokens at the top (one palette)
src/app.js       every behaviour, in one strict-mode IIFE
src/sw.js        service worker (offline support for the installed app)
scripts/build.js inlines styles.css and app.js into index.html → dist/
```

`scripts/build.js` also stamps the version into the app and a content hash
into the service worker, so every release gets a fresh offline cache.

## app.js, top to bottom

The file is ordered so that each section only depends on the ones above it
(function declarations are hoisted, but data is not):

| Section | What it owns |
|---|---|
| storage | `readStore` / `setPref`: the only `localStorage` access, all guarded |
| loading, with repair | validates every saved record; keeps a backup if anything is repaired |
| jobs | job lookup, creation (`ensureJob`), colours, `jobStats`, import merging |
| tags | `TAG_RE`, `tagsOf`, `tagStats` (cached on `dataVersion`), `fillTagged` (text with tag buttons) |
| date helpers | ISO dates, week/month arithmetic, the forgiving CSV date parser |
| rendering | `render()` and one renderer per view: Day, Week, Month, Job, Tag (`collectionCards` is shared by Job and Tag) |
| job dropdown | `jobPicker`: the one `#jobMenu` listbox every Job box opens |
| reordering a day | `placeEntry` / `stepEntry` and the drag, keyboard and touch handles |
| jobs sidebar | the Jobs list: open, rename, recolour, archive, delete, drop-to-link |
| entries anywhere | `findEntry`, `moveEntry`, `linkToJob`, drop targets |
| wishlist & recurring | the two sidebar lists, their editor (with a recurring task's days) and sending items to a day |
| due today | the Due today strip: scheduled recurring tasks not yet logged or skipped today |
| reminders | `checkReminder` (run by `followToday` every minute), `notify` |
| quick phrases | `quickPhrases` (learnt from the log), the Quick add chips |
| actions | adding and removing entries, copy to clipboard, toasts and undo |
| backups, snapshots | the last-backup line, automatic backup to a folder, `idb` (Docket's IndexedDB), whole-state snapshots for undoing a clear or import |
| photos | making, storing and showing photos, the viewer, photos in backups and imports, `tidyPhotos` |
| CSV / JSON backup | import and export, the CSV formula guard |
| wiring | event listeners for the static page controls |
| printable reports | `buildReport` for the open day, week, month or job, and the print hooks |
| clear data, search, help | the three dialogs |
| keyboard shortcuts, hover hints | global key handling and the tooltip |
| installable app | manifest and service-worker registration |
| unexpected errors | the global error net: one calm message, at most every 10s |
| a new day | follows the date past midnight while Docket is left open |
| other tabs | keeps two open tabs in step via the `storage` event |

## State and the render cycle

All state lives in a few variables at the top of the IIFE: `data` (the log,
keyed by `YYYY-MM-DD`), `jobs`, `wishlist`, `recurring`, plus view state
(`view`, `currentDate`, `currentJob`, `currentTag`, `editingId`, …). Photos
are the exception: they're in IndexedDB, and entries hold only their ids.

There is no virtual DOM. **`render()` redraws everything** from that state:
the header, the active view, and the side panel. The data is small (a log is
thousands of short strings at most), so a full redraw is instant, and it
removes a whole class of "the sidebar didn't update" bugs.

A few things a redraw would otherwise recompute are cached, which keeps a
10,000-entry log under 100 ms per change (`safety.spec.js` holds a budget):
formatted date labels (`formatOnce`), icon SVGs (`icon()` clones a parsed
template), and the search index (`searchCorpus`, rebuilt only when
`dataVersion` moves on). If you add a cache, key it on `dataVersion` or on
values that can't change, never on time.

Every change follows the same four steps:

```js
item.text = newText;      // 1. change the state
save();                   // 2. write it (save / saveJobs / saveWishlist / saveRecurring)
render();                 // 3. redraw
toast("Done", undoFn);    // 4. confirm, with Undo where the change is destructive
```

UI that must survive a redraw, such as an open editor or a focused handle,
is described by state (`editingId`, `queueEdit`, `weekAdding`) and rebuilt
by the renderer. Focus is restored explicitly afterwards (`refocusEntry`).

## Rules every change follows

- **Never put saved text into HTML.** User text goes in through
  `textContent` or text nodes only. The only `innerHTML` assignments in
  the app are the fixed icon constants. Search highlighting is built from
  text nodes for the same reason.
- **Never touch `localStorage` directly.** Use `readStore`, `writeStore`
  (via the `save*` functions) or `setPref`. Storage can throw on any call
  (when blocked or full), and the guards are what keep the app running.
- **Every saved record is validated on load** (`cleanItem`, `cleanJob`).
  If you add a field, add it there too, or it will be stripped as damage.
- **Ids are unique within a store.** Entries are found by id across all
  days (`findEntry`), which is what lets the Day, Week and Job views share
  edit, delete and move.
- **Undo is a closure plus a version check.** `toast(msg, undoFn)` records
  the current `dataVersion`. Undo runs only if nothing has been saved since,
  so it can never overwrite later work.
- **Reordering is relative.** Moves are "put this entry before or after that
  one" (`placeEntry`), never an index. That's what makes the Job view, which
  shows only part of each day, reorder correctly.
- **Name days as people say them.** Messages and hints use `niceDay`
  ("Thu 12 Nov"), never the raw `YYYY-MM-DD` key.
- **Tap targets are at least 24 × 24 px** on touch screens (WCAG 2.2), and
  shortcuts that duplicate another route (the activity bars) stay out of the
  Tab order. `usability.spec.js` checks both.
- **Colours come from tokens.** Use the CSS custom properties (`--ink`,
  `--surface`, `--accent`, `--job`, …), never literal colours, so the palette
  can be retuned in one place and the job colours keep working. Muted text (`--ink-3`) is tuned to
  pass WCAG AA on every surface; the accessibility test checks it.
- **Corporate, in light and dark.** A navy application bar (`--nav`), white
  panels and cards (`--panel`, `--surface`) on a cool grey canvas (`--bg`),
  hairline borders (`--line`, `--line-2`) and one corporate-blue accent
  (`--accent`, darker `--accent-2` on hover). Dark mode re-sets the same
  tokens under `:root[data-theme="dark"]`, and under
  `@media (prefers-color-scheme: dark)` for `:root:not([data-theme="light"])`:
  the two lists are identical and must be changed together. Until the person
  presses the top-bar switch the device decides; the switch saves
  `track.appearance.v1` and sets `data-theme` on `<html>` (`applyTheme` in
  app.js, which also keeps `<meta name="theme-color">` and other open tabs in
  step). `color-scheme` follows, so native controls match. Use `--accent`
  only as a fill and `--accent-text` for accent-coloured text or icons: they
  differ in dark mode. The overview pages re-declare the light tokens on
  `.overview` (they are white documents), and printing uses its own `--p-*`
  tokens, so neither changes with the mode.
- **Surfaces are opaque and nothing is blurred.** Every token is a solid
  colour, so a token's contrast is the contrast on screen, and long lists
  cost nothing extra to draw. The only translucency is the dimmed backdrop
  behind dialogs and the soft tints mixed from job colours.
- **One primary action per area.** The first button in the view's toolbar
  (`.side-actions`), the composer's Add and each dialog's main button are
  solid blue; everything else is a white, bordered secondary button.
- **Text contrast is measured, not assumed.** axe-core reasons about declared
  colours, so `contrast.spec.js` also measures from a screenshot: every piece
  of text against the pixels really behind it, on a computer and a phone, in
  light and dark, in each view and dialog. Changing a token is safe as long as that test passes.
- **Soft fills stay neutral.** Use `--wash` for a raised soft surface (Due
  today, reminders), `--bar` for activity bars and `--heat-base` with
  `--heat-1/2/3` for calendar shading. The accent is for solid marks,
  accent edges (`inset 3px 0 0 var(--accent)`), text and focus rings.
  `design.spec.js` checks the soft surfaces are not warm.
- **Job colour is set once, on the container.** `tintJob(el, id)` sets
  `--job`; children read it. A Month cell carries its busiest job's colour,
  and a Jobs row also carries `--share` for its bar.

## Drag and drop

Drags carry a short text payload: `e:<id>` for an entry, `w:<id>` for a
wishlist item, `r:<id>` for a recurring item. Drop targets read it:

- a **day** (Recent days row, Week card, Month cell, the Day log) logs or
  moves the item there: `makeDropTarget`
- an **entry of the same day** reorders: `makeReorderTarget`
- a **job** (sidebar row, open Job view) links the item to it:
  `makeJobDropTarget`

Sources allow `linkMove`, because Chrome refuses a drop whose effect the
source didn't allow. Touch screens can't drag-and-drop, so every reorder
also has ▲ ▼ buttons, and every move has a non-drag route (the editor's date
field, ↳ buttons).

## Keeping data safe

- **Persistent storage:** after the first successful save, `askToKeepData`
  asks the browser (`navigator.storage.persist`) not to evict Docket's
  storage under pressure. It asks once and records the answer.
- **Backup reminder:** each export records the date and entry count
  (`noteBackup`). The Backup section shows "Last backup …", and turns into a
  reminder after 14 days if the log has changed, or straight away with 20+
  entries and no backup at all.
- **Undoable imports and clears:** `snapshotState` copies all four stores
  before the change; Undo hands it to `restoreState`.
- **CSV formula guard:** `csvSafe` / `csvUnsafe` add and remove the leading
  apostrophe described in DATA-FORMAT.md.
- **Error net:** uncaught errors and rejections show one message (at most
  every 10 seconds). Saved data is never touched by it.
- **Midnight:** `followToday` runs on focus, on becoming visible and every
  minute. If you were looking at today, you move to the new today.
- **Length limits:** entry and list boxes take up to 1,000 characters,
  job names 60.
- **Automatic backup to a folder:** where `showDirectoryPicker` exists, the
  user picks a folder and every successful `writeStore` schedules a write
  (`scheduleAutoBackup`, 2s debounce) of `backupJSON()` to that day's
  `docket-backup-YYYY-MM-DD.json`. Writes run one at a time, a result that
  arrives after the folder was changed or turned off is dropped, and
  `pruneAutoBackups` removes only Docket's own dated files beyond the newest
  30. The folder handle is kept in IndexedDB (`handleStore`), the only
  storage that can hold one. A later session may need the user's OK again:
  the state is then `paused` until **Resume** (a click is required to ask).
  Tests stub only the picker, handing back a folder from the browser's
  private file system, so the rest is the real API.

## Jobs: archived, and the job boxes

A job's `archived` flag hides it from the Jobs list (until **Show archived**)
and from the job boxes' suggestions. Nothing that points at it changes.
User-facing job boxes go through `useJob`, which restores an archived job
when new work is logged against it; imports call `ensureJob` directly, so
restoring a backup never un-archives. `setArchived` is the one place the
flag changes, with Undo.

## Tags, Quick add and Reminders

None of these adds saved data.

- **Tags** are parsed from entry text (`TAG_RE`: `#` then a letter, up to 40
  letters, digits, `-`, `_`; not after a letter, digit, `/` or `&`). They're
  compared in lower case. The Tag view (`view === "tag"`, `currentTag`) is
  a collection like the Job view: no ← →, its own Copy, and printing goes
  through `buildReport` with a `{ from, to, job: "", tag, kind: "tag" }` spec.
  The Reports dialog adds `tag` to its spec. Inline tag buttons are
  `tabindex="-1"`; the Tags list is the keyboard route.
- **Quick add** (`quickPhrases`) looks at the last 120 days: a wording (case
  and spacing ignored) on the same job — or none — logged on 2+ days, on an
  active job, not already on the open day or due today. Ranked by recency-
  weighted use, with the Job box's job first. Hidden ones are a preference.
- **Reminders** are page-side: `checkReminder` runs at start, on focus and
  every minute (`followToday`). Once a day, after the chosen time, if
  `dueToday()` has anything: a toast when the page is visible and focused,
  otherwise a notification — through the service worker's
  `showNotification` when it controls the page (the installed app), or
  `new Notification`. The service worker's `notificationclick` focuses or
  opens Docket. Nothing can fire once every Docket window is closed.

## Photos

- **Storage:** IndexedDB `docket`, version 2 (`idb(store, mode, op)` opens,
  runs one transaction, closes). Store `photos`, keyed by `id`, holds the
  picture shrunk to 1600 px (JPEG 0.82) and a 360 px thumbnail, as
  `ArrayBuffer`s (the most widely storable form). Entries carry
  `photos: [id, …]`, validated by `cleanPhotoIds`.
- **Adding** decodes with an `<img>` (which applies the camera's rotation),
  draws to a canvas and encodes. Failures are counted per file; a full
  disk (`QuotaExceededError`) stops the batch and says so.
- **Removing** a photo or an entry only changes the entry, so Undo works.
  `tidyPhotos` (a few seconds after start) deletes pictures nothing points
  at that are over an hour old — the hour covers another tab that has
  stored a picture but not yet saved its entry.
- **Showing:** thumbnails are object URLs, made once per photo per session
  (`thumbWaits`). A photo that isn't in IndexedDB shows as missing.
- **Backups:** `exportData` is async and adds `_photos` (base64) from
  `photoPayload`. Auto-backup keeps `backupJSON()` small and writes
  `photos/<id>.jpg` once per photo (`writeAutoPhotos`, which lists the
  folder once per session). Import stores `_photos` after the merge
  (`storeImportedPhotos`), and Import JSON also takes picture files named
  like Docket photos (`importPhotoFiles`). `mergeItem` records the item an
  incoming one became in `ctx.last`, so its photos can follow it.

## Recurring schedules

`days` on a recurring task is a sorted list of weekdays (0 = Sunday, as
`Date.getDay` counts). `dueToday` offers each scheduled task on its days
until it's logged (same words and job, `loggedOn`) or skipped. Skips are a
preference for today only (`track.skipped.v1`), not data. `scheduleLabel`
and `parseSchedule` turn days into words and back; the CSV uses them.

## Printing

`buildReport` fills `#printReport` with a report of the open view (text
nodes only): the day, week or month (`viewDays`, shared with Copy) or the
job. The Print / PDF button and `beforeprint` (Ctrl+P, the browser menu) add
`body.print-report`; the print stylesheet then hides the app and shows only
the report. `afterprint` removes the class. The button won't print an empty
period; it says so instead.

The report is in the app's own look, on a white page:

- `@page { margin: 0 }`; the report supplies its own margins. `buildReport`
  puts everything in one cell of a table (`.rp-frame`) whose empty `<thead>`
  and `<tfoot>` repeat on each page: they are every page's top and bottom
  margin. Side margins are padding on `body`.
- The print block has its own `--p-*` tokens in points, mirroring the screen
  tokens: a navy title band (`--p-band`), the first figure solid
  (`--p-hero`), tinted cards (`--p-card`) and job colours throughout.
- `print-color-adjust: exact` on the root, body and report keeps the
  band, tiles, bars and job colours from being dropped.

That **Branded** report uses colour fills, so there is a second style, **Paper**:
`buildReport` adds `.paper` to the report and `preparePrint` adds
`print-paper` to the body, and one block at the end of the print CSS swaps
the `--p-*` tokens for dark ink on white, with hairlines and no fills. The
choice is a stored preference (`track.printstyle.v1`), set in the Reports
dialog and used by every print.

`buildReport(spec)` prints the open view when called with nothing. Given a
spec from the Reports dialog (`{ from, to, job }`, where `job` is an id, `""`
for all jobs or `"none"`), it prints that stretch instead. `window.print()`
fires `beforeprint`, which rebuilds the report, so the dialog parks its spec
in `printSpec` until `afterprint` clears it — otherwise the open view would
replace the chosen report at the last moment. Job colours arrive the
same way as on screen, as `--job` set by `tintJob`; a job's report sets it on
the whole report.

## Docket at a glance (features and roadmap)

A designed, four-page overview — cover, two pages of features, roadmap —
for showing someone what Docket does. Its markup is one block in
`index.html` and its styles one block in `styles.css`, each between
`overview:start` and `overview:end` markers, so it can be found and changed
in one place.

- **On screen** it's a dialog (`#overviewOverlay`); the pages are cards that
  reflow to one column on a phone.
- **On paper** (`body.print-overview`, set by `preparePrint` whenever the
  dialog is open) each `.ov-page` is exactly one A4 sheet, edge to edge, with
  its own background (the cover is navy, the rest white). Animations are
  switched off in print, because printing restarts them and the dialog's
  fade-in would print invisible.
- **Fitting each sheet.** Fonts differ between computers, and a wider one
  (DejaVu Sans, common on Linux) pushes a page's content past its sheet.
  Before printing, `fitOverviewPages` adds `.ov-measure`, which lays the
  pages out at A4 size, and gives any page that runs over a `--fit` zoom
  for its contents; the class comes off in the same task, so it is never
  painted. The phone reflow is a container query on `.overview` (not a
  media query), so measuring at A4 width works on a phone too.
- **The PDF** is made ahead of time, not in the browser: `npm run overview`
  opens the built app, prints the pages with Chromium and writes
  `src/overview/Docket-Overview.pdf`, refusing if any page's content runs off
  its sheet. The build copies it to `dist/`; the server sends it with
  `no-cache`, since its name stays the same across releases.
- **Download PDF** fetches that file and saves it. When there's nothing to
  fetch — opened as a file, or offline before it was ever downloaded — it
  prints the pages instead, and the print dialog's *Save as PDF* makes the
  same thing.
- **Keeping it current.** `scripts/overview-source.js` hashes the two marked
  blocks and the version. `npm run overview` records the hash in
  `src/overview/source.sha256`; the build warns, and `overview.spec.js`
  fails, when they differ. The version is in the hash because the cover
  shows it, so every release re-makes the PDF.

The roadmap's words also live in `docs/ROADMAP.md`; change both together.

## Reports and pasted lists

Both exist for whoever does the paperwork, and neither changes the model.

- **Reports** (`openReport`, `reportSpec`, `reportEntries`) is a dialog
  over the same data: a period (presets from `periodRange`, or custom
  dates — typed backwards still works), and a job filter. `syncReport`
  counts the result live and disables the actions when it is empty. The
  three outputs are the printed report above, `reportAsText` (copy) and
  `reportAsCSV` — a plain sheet, `Date,Day,Task,Job`, one row per entry,
  with the same quoting and formula-neutralising as the backup CSV. It is
  not a backup, is never imported, and does not reset the backup reminder.
- **Pasting a list** (`pastedLines`, `pasteMany`): a paste of two or more
  non-empty lines into an *empty* entry, Wishlist or Recurring box adds one
  item per line (list markers stripped, tabs joined with " · ", capped at
  200), saved once, with a single Undo. Anything else is left to the
  browser. The job is only looked up once the paste is known to be a list,
  so an ordinary paste can never create a job.

## Two tabs, blocked storage, damaged data

- **Two tabs:** when one tab saves, the browser fires `storage` in the
  others, which reload from storage and redraw. Today's Due today skips
  follow the same way. Pending undos are dropped,
  because they refer to the old copies.
- **Blocked storage:** the app starts, works for the session, shows "Not
  saved", and says so in a message. The first-run guide doesn't open,
  because it couldn't remember being seen.
- **Damaged data:** unreadable records are repaired or dropped on load.
  The original is kept under `<key>.before-repair` before the cleaned
  version is saved, and a message says so.

## The server

`server.js` is a small Express app that serves `dist/` with:

- a Content-Security-Policy that allows the page's inline scripts **by
  hash**, recomputed when the file changes, so no `unsafe-inline` script;
- `no-cache` on the page, manifest and service worker, so updates land on
  the next launch; long caching for icons;
- precompressed delivery: the build writes `.br` and `.gz` copies of the
  page, service worker, manifest and SVG icon, and `servePrecompressed`
  sends one when the browser accepts it (brotli first), with the same headers
  via `applyHeaders` and `Vary: Accept-Encoding`. The page goes out at about
  a fifth of its size, and nothing is compressed per request;
- `/healthz` for the platform and `/download` for the standalone file;
- `PORT` and `HOST` from the environment, or from an optional `.env`
  (`process.loadEnvFile`, which never overrides a variable already set);
- JSON 404s and a graceful shutdown on `SIGTERM`.

## Tests and checks

`npm test` builds, then runs the Playwright suites in `tests/` against the
real server in Chromium:

| Suite | Covers |
|---|---|
| `jobs`, `lists-and-jobs` | jobs end to end, list items with jobs |
| `jobpicker` | the Job dropdown: mouse, keyboard, filtering, new and archived jobs, editors |
| `roadmap` | tags (list, Tag view, inline tags, report filter), Quick add, reminders (in-app and notification) |
| `photos` | adding, the viewer, remove/Undo, Week badge, Export/Import JSON with photos, photo files, tidying |
| `entries`, `reorder`, `ease` | moving, editing anywhere, reordering, search, undo, quick-add |
| `clear-data` | Clear data, Undo, and clear → re-import round trips |
| `design` | job colours, light/dark (follows the device, then the switch; remembered; synced across tabs; overview stays white), the job-shaded calendar, slim empty days, clickable totals, the greeting, neutral soft surfaces |
| `contrast` | text contrast measured from real pixels (computer and phone, light and dark, every view and dialog); the corporate surfaces: navy bar, opaque panels, nothing blurred |
| `layout` | three columns on PC, the small-laptop and phone fallbacks |
| `robustness` | blocked storage, damaged data and impossible dates, oversized imports, two tabs (including Due today skips), stale undo |
| `safety` | CSV formula guard, undoing imports, the backup reminder, the error net, midnight, a speed budget at 10,000 entries |
| `overview` | Docket at a glance: opening it, its pages, downloading the PDF, the print fallback, one A4 page per section, and that the PDF is up to date |
| `backoffice` | Reports: periods, job filters, copy, the Excel sheet, printing a chosen report Branded or on Paper; pasting a list into the entry, Wishlist and Recurring boxes |
| `organise` | archiving and restoring jobs, printable day, week, month and job reports |
| `recurring` | recurring schedules, the Due today strip, schedules and archived jobs through CSV and JSON |
| `autobackup` | automatic backup to a folder: writing, pruning, remembering, changing folder, pausing, turning off, the photos folder |
| `a11y` | axe-core, WCAG 2.1 A/AA, every view and dialog (and the message bar), on light and dark systems |
| `journeys` | the totals, copying a week or month, Clear this day, moving by date, Recent days' month controls, the + buttons, the floating +, dialogs' ✕ |
| `usability` | the skip link and Tab stops, friendly day names in messages, phone first view, 24 px tap targets |
| `app` | server headers, CSP and compression, installability, offline use, the standalone file |

The suites read as user-acceptance scripts: one realistic flow per test,
with a named `check` at each step. They're soft assertions, so a failure
reports every broken step, not just the first.

`npm run check` runs ESLint (`eslint.config.js`, the recommended rule set)
and syntax-checks the browser scripts.

CI (`.github/workflows/ci.yml`) runs, in order: `npm audit --omit=dev
--audit-level=high`, `npm run check`, then `npm test`. Keep the Playwright
version in `package.json` exact: CI installs the browser that version expects,
and a mismatched browser fails in confusing ways. Runners are pinned to
`ubuntu-24.04` for the same reason. Tests that need storage to survive a
reload of a stored folder handle (the auto-backup suite) use a persistent
profile, as real browsers do.
