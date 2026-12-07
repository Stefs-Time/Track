(function () {
  "use strict";
  // Storage keys keep the app's original "track." prefix on purpose:
  // data saved before the rename to Docket must keep loading.
  var STORE_KEY = "track.tasks.v1";
  var WISH_KEY = "track.wishlist.v1";
  var REC_KEY = "track.recurring.v1";
  var VIEW_KEY = "track.view.v1";
  var JOB_KEY = "track.jobs.v1";
  var HELP_KEY = "track.helpseen.v1";

  // ---------- storage ----------
  // localStorage can be full, or blocked outright (some private windows,
  // site data disabled), and then *any* access throws. Every read and write
  // goes through these guards so Docket always starts; when storage is
  // unavailable it runs for the session and says plainly that nothing is
  // being saved.
  var storageBlocked = false;
  function readStore(key) {
    try { return localStorage.getItem(key); }
    catch (e) { storageBlocked = true; return null; }
  }
  // Preferences (view, guide seen) are conveniences: if they can't be
  // stored the app simply forgets them, so failures are ignored on purpose.
  function setPref(key, value) {
    try {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    } catch (e) { /* a preference that can't be saved is just forgotten */ }
  }
  // Docket had a light/dark switch until 3.0; that old saved choice is never
  // read again (it could pin a look from years ago) and is tidied away.
  setPref("track.theme.v1", null);

  // ---------- appearance: light or dark ----------
  // With nothing chosen, Docket follows the device (the CSS does that on its
  // own, via prefers-color-scheme). Choosing pins the look on <html> as
  // data-theme, applied here before the first render so there's no flash.
  var APPEAR_KEY = "track.appearance.v1";
  var systemDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function chosenTheme() {
    var v = readStore(APPEAR_KEY);
    return v === "light" || v === "dark" ? v : "";
  }
  function currentTheme() {
    return chosenTheme() || (systemDark && systemDark.matches ? "dark" : "light");
  }
  function applyTheme() {
    var chosen = chosenTheme();
    if (chosen) document.documentElement.setAttribute("data-theme", chosen);
    else document.documentElement.removeAttribute("data-theme");
    var dark = currentTheme() === "dark";
    var btn = document.getElementById("themeBtn");
    if (btn) {
      btn.setAttribute("aria-pressed", dark ? "true" : "false");
      btn.dataset.tip = dark ? "Dark mode is on — click for light" : "Light mode is on — click for dark";
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0a0f18" : "#0f1e36");
  }
  applyTheme();

  // ---------- loading, with repair ----------
  // Saved data is validated item by item, so one damaged or hand-edited
  // record is fixed or dropped instead of breaking the whole log. If anything
  // had to change, the original text is kept under "<key>.before-repair"
  // before the cleaned data is saved over it.
  var repairs = {};          // key -> original raw text, for anything repaired
  var seenIds = {};          // ids must be unique within a store, or edits hit the wrong item
  function uniqueId(id) {
    if (typeof id !== "string" || id === "" || seenIds[id]) id = newId();
    seenIds[id] = true;
    return id;
  }
  function readJSON(key, fallback) {
    var raw = readStore(key);
    if (!raw) return { value: fallback, raw: null };
    try { return { value: JSON.parse(raw), raw: raw }; }
    catch (e) { repairs[key] = raw; return { value: fallback, raw: raw }; }
  }
  // An entry, wishlist or recurring item: {id, text, job?}. A bare string
  // (from old or hand-made files) becomes the text.
  function cleanItem(it) {
    if (typeof it === "string") it = { text: it };
    if (!it || typeof it !== "object") return null;
    var text = typeof it.text === "string" ? it.text : typeof it.text === "number" ? String(it.text) : "";
    if (text.trim() === "") return null;
    var out = { id: uniqueId(it.id), text: text };
    if (typeof it.job === "string" && it.job !== "") out.job = it.job;
    var photos = cleanPhotoIds(it.photos);
    if (photos) out.photos = photos;
    return out;
  }
  // An entry's photos: the ids of photos kept in IndexedDB, at most
  // PHOTOS_PER_ENTRY, each once. Anything else is dropped.
  var PHOTO_ID = /^p[\w-]{4,40}$/;
  var PHOTOS_PER_ENTRY = 10;
  function cleanPhotoIds(p) {
    if (!Array.isArray(p)) return null;
    var out = [];
    p.forEach(function (id) { if (typeof id === "string" && PHOTO_ID.test(id) && out.indexOf(id) === -1) out.push(id); });
    return out.length ? out.slice(0, PHOTOS_PER_ENTRY) : null;
  }
  // A job: {id, text, color, archived?}. Archived jobs keep their entries
  // and colour but drop out of the Jobs list and the job boxes.
  function cleanJob(j) {
    if (!j || typeof j !== "object" || typeof j.text !== "string" || j.text.trim() === "") return null;
    var out = { id: uniqueId(j.id), text: j.text.trim() };
    if (typeof j.color === "number" && j.color % 1 === 0) out.color = j.color; // range-checked once colours load
    if (j.archived === true) out.archived = true;
    return out;
  }
  // A recurring task may repeat on set weekdays: days is a sorted list of
  // 0–6 (Sunday–Saturday, as Date.getDay counts them). No days = no schedule.
  function cleanDays(d) {
    if (!Array.isArray(d)) return null;
    var out = [];
    d.forEach(function (n) {
      if (typeof n === "number" && n % 1 === 0 && n >= 0 && n <= 6 && out.indexOf(n) === -1) out.push(n);
    });
    return out.length ? out.sort() : null;
  }
  function cleanRec(it) {
    var out = cleanItem(it);
    var days = out && it && typeof it === "object" ? cleanDays(it.days) : null;
    if (days) out.days = days;
    return out;
  }
  // JSON with object keys in a fixed order, so a record whose fields were
  // added in a different order isn't mistaken for a damaged one.
  function canon(v) {
    return JSON.stringify(v, function (k, val) {
      if (!val || typeof val !== "object" || Array.isArray(val)) return val;
      var o = {};
      Object.keys(val).sort().forEach(function (key) { o[key] = val[key]; });
      return o;
    });
  }
  // A day key must be a real date: "2026-02-30" would otherwise be shown as
  // a different day than it's stored under.
  function isRealDay(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    var t = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    return t.getFullYear() === +d.slice(0, 4) && t.getMonth() === +d.slice(5, 7) - 1 && t.getDate() === +d.slice(8, 10);
  }
  function load() {
    seenIds = {};
    var got = readJSON(STORE_KEY, {});
    var parsed = got.value, out = {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      Object.keys(parsed).forEach(function (d) {
        if (!isRealDay(d) || !Array.isArray(parsed[d])) return;
        var list = parsed[d].map(cleanItem).filter(Boolean);
        if (list.length) out[d] = list;
      });
    }
    if (got.raw && JSON.stringify(out) !== got.raw && JSON.stringify(out) !== JSON.stringify(parsed)) repairs[STORE_KEY] = got.raw;
    return out;
  }
  function loadList(key, clean) {
    seenIds = {};
    var got = readJSON(key, []);
    var out = Array.isArray(got.value) ? got.value.map(clean || cleanItem).filter(Boolean) : [];
    if (got.raw && canon(out) !== canon(got.value)) repairs[key] = got.raw;
    return out;
  }

  var data = load();                          // { "YYYY-MM-DD": [{id, text, job?}, …] } — job is a job id
  var wishlist = loadList(WISH_KEY);          // [{id, text, job?}, …]
  var recurring = loadList(REC_KEY, cleanRec); // [{id, text, job?, days?}, …]
  var jobs = loadList(JOB_KEY, cleanJob);     // [{id, text, color, archived?}, …] — text is the job's name
  var currentDate = todayISO();
  var currentJob = null;      // job id shown by the Job view
  var editingId = null;
  var view = (function () {
    var v = readStore(VIEW_KEY);
    return (v === "week" || v === "month") ? v : "day";
  })();

  // Every data write goes through here. dataVersion counts writes, so an
  // Undo can tell when the log has changed since the action it would undo.
  var storageBroken = false;
  var dataVersion = 0;
  function writeStore(key, value) {
    dataVersion++;
    try {
      localStorage.setItem(key, value);
      if (storageBroken) {
        storageBroken = false;
        toast("Saving again — your log is being stored");
      }
      pulseSaved();
      scheduleAutoBackup();
      return true;
    } catch (e) {
      failSaved();
      if (!storageBroken) {
        storageBroken = true;
        toast("Couldn't save — this browser's storage is full or blocked. Export a backup before closing.");
      }
      return false;
    }
  }
  function save() {
    // prune empty days so the sidebar stays clean
    Object.keys(data).forEach(function (d) {
      if (!data[d] || data[d].length === 0) delete data[d];
    });
    if (writeStore(STORE_KEY, JSON.stringify(data))) askToKeepData();
  }
  // Browsers may clear a site's storage under pressure (Safari does after a
  // week without visits). Asking for persistent storage tells them not to.
  // Chrome and Edge decide quietly; Firefox may ask the user once. Asked only
  // after something has been saved, and only once.
  var PERSIST_KEY = "track.persist.v1";
  function askToKeepData() {
    if (!navigator.storage || !navigator.storage.persist || readStore(PERSIST_KEY)) return;
    setPref(PERSIST_KEY, "asked");
    navigator.storage.persist().then(function (granted) {
      setPref(PERSIST_KEY, granted ? "granted" : "declined");
    }, function () { /* not available here (e.g. file://) — nothing to do */ });
  }
  function newId() {
    return Date.now() + "-" + Math.random().toString(36).slice(2, 7);
  }
  function saveWishlist() {
    writeStore(WISH_KEY, JSON.stringify(wishlist));
  }
  function saveRecurring() {
    writeStore(REC_KEY, JSON.stringify(recurring));
  }
  function saveJobs() {
    writeStore(JOB_KEY, JSON.stringify(jobs));
  }

  // ---------- jobs ----------
  // A job groups entries across days (a client, site or project). Entries
  // point at a job by id, so renaming a job never touches the log itself.
  var JOB_MAX = 60;
  var TEXT_MAX = 1000; // an entry or list item; stops a stray paste of a whole document
  function cleanJobName(name) {
    return String(name || "").replace(/\s+/g, " ").trim().slice(0, JOB_MAX);
  }
  function jobById(id) {
    if (!id) return null;
    for (var i = 0; i < jobs.length; i++) if (jobs[i].id === id) return jobs[i];
    return null;
  }
  function jobByName(name) {
    var n = cleanJobName(name).toLowerCase();
    if (n === "") return null;
    for (var i = 0; i < jobs.length; i++) if (jobs[i].text.toLowerCase() === n) return jobs[i];
    return null;
  }
  // Name → id, creating the job the first time a name is used ("" → null).
  function ensureJob(name, color) {
    var clean = cleanJobName(name);
    if (clean === "") return null;
    var found = jobByName(clean);
    if (found) return found.id;
    var job = { id: newId(), text: clean, color: validColor(color) ? color : nextJobColor() };
    jobs.push(job);
    saveJobs();
    return job.id;
  }
  // The job boxes use this: picking an archived job for new work means it
  // isn't finished after all, so it comes back to the Jobs list. (Imports
  // call ensureJob directly — restoring a backup never un-archives.)
  function useJob(name) {
    var id = ensureJob(name);
    var j = jobById(id);
    if (j && j.archived) {
      delete j.archived;
      saveJobs();
      toast("“" + j.text + "” is back in your Jobs — it was archived");
    }
    return id;
  }
  function activeJobs() {
    return jobs.filter(function (j) { return !j.archived; });
  }

  // Every job has a colour, shown on its pills, entries, calendar bars and
  // Job view. Picked from a fixed palette that reads well on light and dark;
  // new jobs take the least-used colour so neighbours rarely match.
  var JOB_COLORS = ["#3e7bfa", "#12a37f", "#9b5cf6", "#e09a00", "#e8458b", "#0ea5b7", "#e5484d", "#6e9e1c"];
  function validColor(c) { return typeof c === "number" && c >= 0 && c < JOB_COLORS.length && c % 1 === 0; }
  function nextJobColor() {
    var used = JOB_COLORS.map(function () { return 0; });
    jobs.forEach(function (j) { if (validColor(j.color)) used[j.color]++; });
    var best = 0;
    for (var i = 1; i < used.length; i++) if (used[i] < used[best]) best = i;
    return best;
  }
  function jobColor(idOrJob) {
    var j = typeof idOrJob === "string" ? jobById(idOrJob) : idOrJob;
    return j && validColor(j.color) ? JOB_COLORS[j.color] : "";
  }
  // Paint an element with a job's colour (read by CSS as --job).
  function tintJob(el, jobId) {
    var c = jobColor(jobId);
    if (c) el.style.setProperty("--job", c);
  }
  // Jobs made before colours existed get one, once.
  (function colourExistingJobs() {
    var changed = false;
    jobs.forEach(function (j) {
      if (!validColor(j.color)) { j.color = nextJobColor(); changed = true; }
    });
    if (changed) saveJobs();
  })();
  function jobName(entry) {
    var j = entry && jobById(entry.job);
    return j ? j.text : "";
  }
  // One pass over the log: per job, entry count, days worked, first/last day.
  function jobStats() {
    var stats = {};
    Object.keys(data).forEach(function (d) {
      (data[d] || []).forEach(function (it) {
        if (!it.job || !jobById(it.job)) return;
        var st = stats[it.job] || (stats[it.job] = { n: 0, days: [], first: d, last: d });
        st.n++;
        if (st.days.indexOf(d) === -1) st.days.push(d);
        if (d < st.first) st.first = d;
        if (d > st.last) st.last = d;
      });
    });
    return stats;
  }
  // ---------- tags ----------
  // A tag is a #word typed anywhere in an entry ("Fitted blinds #install").
  // Tags live in the text itself, so every backup, CSV, report and search
  // already carries them; nothing about the saved data changes. They're
  // matched without case, start with a letter, and run up to 40 letters,
  // digits, "-" or "_". A # straight after a letter, digit or "/" isn't a
  // tag, so "C#", "no#1" and "site.com/#top" stay plain text.
  var TAG_RE = /(^|[^\p{L}\p{N}_&/#])#(\p{L}[\p{L}\p{N}_-]{0,39})/gu;
  var currentTag = null;      // tag shown by the Tag view (lower case)
  function tagKey(t) { return t.replace(/[-_]+$/, "").toLowerCase(); }
  /** The tags in a piece of text, lower case, each once, in order. */
  function tagsOf(text) {
    var out = [];
    String(text || "").replace(TAG_RE, function (m, pre, t) {
      var k = tagKey(t);
      if (k && out.indexOf(k) === -1) out.push(k);
      return m;
    });
    return out;
  }
  function hasTag(it, tag) { return tagsOf(it.text).indexOf(tag) !== -1; }
  // Per tag: entries, days worked, last day. Rebuilt once per data change.
  var tagCache = { version: -1, stats: {} };
  function tagStats() {
    if (tagCache.version === dataVersion) return tagCache.stats;
    var stats = {};
    Object.keys(data).forEach(function (d) {
      (data[d] || []).forEach(function (it) {
        if (it.text.indexOf("#") === -1) return;
        tagsOf(it.text).forEach(function (t) {
          var st = stats[t] || (stats[t] = { n: 0, days: [], first: d, last: d });
          st.n++;
          if (st.days.indexOf(d) === -1) st.days.push(d);
          if (d < st.first) st.first = d;
          if (d > st.last) st.last = d;
        });
      });
    });
    tagCache = { version: dataVersion, stats: stats };
    return stats;
  }
  /** Tags by how often they're used, then by name. */
  function tagsByUse() {
    var st = tagStats();
    return Object.keys(st).sort(function (a, b) { return st[b].n - st[a].n || a.localeCompare(b); });
  }
  // Puts text into el with each #tag as a small button that opens its Tag
  // view. Text nodes only, so saved text is never read as HTML. The tag
  // buttons stay out of the Tab order: the Tags list is the keyboard route.
  function fillTagged(el, text) {
    if (text.indexOf("#") === -1) { el.textContent = text; return; }
    var last = 0;
    String(text).replace(TAG_RE, function (m, pre, t, at) {
      var start = at + pre.length;
      if (start > last) el.appendChild(document.createTextNode(text.slice(last, start)));
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tag";
      b.tabIndex = -1;
      b.textContent = "#" + t;
      b.dataset.tip = "See every entry tagged #" + tagKey(t) + ", across all jobs";
      b.addEventListener("click", function (e) { e.stopPropagation(); openTag(tagKey(t)); });
      b.addEventListener("dblclick", function (e) { e.stopPropagation(); });
      el.appendChild(b);
      last = start + 1 + t.length;
      return m;
    });
    if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
  }
  function openTag(tag) {
    currentTag = tag;
    editingId = null;
    setView("tag");
  }

  var pulseTimer;
  function pulseSaved() {
    var p = document.getElementById("savedPill");
    p.classList.remove("failed");
    p.firstChild.textContent = "●";
    p.lastChild.textContent = " Auto-saved locally";
    p.dataset.tip = "Everything saves to this browser automatically — keep an occasional Export as a backup";
    p.classList.add("pulse");
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(function () { p.classList.remove("pulse"); }, 900);
  }
  // The pill is the only always-visible promise that the data is safe;
  // when a write fails it has to stop making that promise.
  function failSaved() {
    var p = document.getElementById("savedPill");
    clearTimeout(pulseTimer);
    p.classList.remove("pulse");
    p.classList.add("failed");
    p.firstChild.textContent = "▲";
    p.lastChild.textContent = " Not saved";
    p.dataset.tip = "This browser refused to store the last change — export a backup before you close the file";
  }

  // ---------- date helpers ----------
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + "-" +
      String(d.getMonth() + 1).padStart(2, "0") + "-" +
      String(d.getDate()).padStart(2, "0");
  }
  function shiftDay(iso, delta) {
    var p = iso.split("-");
    var d = new Date(+p[0], +p[1] - 1, +p[2] + delta);
    return d.getFullYear() + "-" +
      String(d.getMonth() + 1).padStart(2, "0") + "-" +
      String(d.getDate()).padStart(2, "0");
  }
  function dateObj(iso) {
    var p = iso.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  // Formatting through the locale is slow when it happens thousands of times
  // per redraw (a long Job view, the search index), so each format gets one
  // reusable formatter and every label is remembered — a date's label never
  // changes while the page is open.
  var FMT_LONG = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  var FMT_MONTH = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
  var dateLabels = {};
  function formatOnce(fmt, tag, iso) {
    var key = tag + iso;
    return dateLabels[key] || (dateLabels[key] = fmt.format(dateObj(iso)));
  }
  function prettyDate(iso) { return formatOnce(FMT_LONG, "L", iso); }
  // "Today — Thursday 17 July 2026" when the date is near enough to name.
  function dayHeading(iso) {
    var rel = iso === todayISO() ? "Today"
            : iso === shiftDay(todayISO(), -1) ? "Yesterday"
            : iso === shiftDay(todayISO(), 1) ? "Tomorrow" : null;
    return rel ? rel + " — " + prettyDate(iso) : prettyDate(iso);
  }
  var DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var LONGDOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // "Thu 12 Nov" (with the year when it isn't this one): how a day is named
  // in messages and hints, never the raw 2026-11-12.
  function niceDay(iso) {
    var d = dateObj(iso);
    return DOW[d.getDay()] + " " + d.getDate() + " " + MON[d.getMonth()] +
      (d.getFullYear() !== new Date().getFullYear() ? " " + d.getFullYear() : "");
  }

  // Recurring schedules, weeks shown Monday first. Labels read naturally
  // ("Every Friday", "Weekdays") and are also what the CSV carries.
  var WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
  function scheduleLabel(days) {
    if (!days || !days.length) return "";
    var key = days.join("");
    if (key === "0123456") return "Every day";
    if (key === "12345") return "Weekdays";
    if (key === "06") return "Weekends";
    if (days.length === 1) return "Every " + LONGDOW[days[0]];
    return WEEK_ORDER.filter(function (d) { return days.indexOf(d) !== -1; })
      .map(function (d) { return DOW[d]; }).join(" ");
  }
  // The reverse, forgiving: "Fri", "fridays", "Mon, Wed", "weekdays", "daily".
  function parseSchedule(text) {
    var t = String(text || "").toLowerCase().replace(/every/g, " ").trim();
    if (t === "") return null;
    if (/^(day|daily)$/.test(t.replace(/\s+/g, ""))) return [0, 1, 2, 3, 4, 5, 6];
    if (/^weekdays?$/.test(t)) return [1, 2, 3, 4, 5];
    if (/^weekends?$/.test(t)) return [0, 6];
    var names = DOW.map(function (d) { return d.toLowerCase(); });
    var out = [];
    t.split(/[^a-z]+/).forEach(function (w) {
      var i = w.length >= 3 ? names.indexOf(w.slice(0, 3)) : -1;
      if (i !== -1) out.push(i);
    });
    return cleanDays(out);
  }
  function isoOf(d) {
    return d.getFullYear() + "-" +
      String(d.getMonth() + 1).padStart(2, "0") + "-" +
      String(d.getDate()).padStart(2, "0");
  }
  function weekStart(iso) { // Monday-first weeks
    var d = dateObj(iso);
    return shiftDay(iso, -((d.getDay() + 6) % 7));
  }
  function shiftMonth(iso, delta) {
    var d = dateObj(iso);
    var first = new Date(d.getFullYear(), d.getMonth() + delta, 1);
    var maxDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return isoOf(new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), maxDay)));
  }
  function monthLabel(iso) { return formatOnce(FMT_MONTH, "M", iso); }
  function weekLabel(iso) {
    var ws = dateObj(weekStart(iso));
    var we = dateObj(shiftDay(weekStart(iso), 6));
    var a = ws.getDate() + (ws.getMonth() !== we.getMonth() ? " " + MON[ws.getMonth()] : "");
    return "Week of " + a + " – " + we.getDate() + " " + MON[we.getMonth()] + " " + we.getFullYear();
  }

  // Accepts 2026-07-05, 2026/07/05, 05/07/2026, 5-7-2026, 05.07.2026.
  // Day-first is assumed for d/m/y unless the first number can only be a month.
  function parseDateFlexible(s) {
    s = String(s || "").trim();
    var m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    var y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
      if (!m) return null;
      d = +m[1]; mo = +m[2]; y = +m[3];
      if (mo > 12 && d <= 12) { var t = d; d = mo; mo = t; } // clearly month-first
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var check = new Date(y, mo - 1, d);
    if (check.getFullYear() !== y || check.getMonth() !== mo - 1 || check.getDate() !== d) return null;
    return y + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }

  // ---------- rendering ----------
  var $ = function (id) { return document.getElementById(id); };

  // Crisp stroke icons for the buttons that JS builds on every render.
  var ICONS = {
    pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    send: '<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
    job: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
    restore: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h2"/><path d="M20 8v11a2 2 0 0 1-2 2h-2"/><path d="m9 15 3-3 3 3"/><path d="M12 12v9"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>'
  };
  // Each icon is parsed once; every button gets a cheap copy of it.
  var iconTemplates = {};
  function icon(name) {
    if (!iconTemplates[name]) {
      var t = document.createElement("span");
      t.className = "ic";
      t.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
      iconTemplates[name] = t;
    }
    return iconTemplates[name].cloneNode(true);
  }

  // ---------- job dropdown ----------
  // Every Job box is a real dropdown. Clicking it (or its ▾, ↓ or Alt+↓)
  // lists every job — most recently worked first, "No job" at the top —
  // whatever is already in the box. Typing narrows the list and offers to
  // start a new job with that name. ↑ ↓ move, Enter picks, Esc closes.
  // One menu (#jobMenu) serves every box, so it is never clipped by a card.
  var jobChoices = []; // active jobs in menu order; renderJobs keeps it fresh
  var jobPicker = (function () {
    var menu = null;
    var input = null, wrap = null, opts = null;
    var rows = [], active = -1, filtering = false, picking = false;

    function el() { return menu || (menu = $("jobMenu")); }
    function isOpenFor(inp) { return input === inp && !el().hidden; }

    function buildRows() {
      var q = filtering ? cleanJobName(input.value) : "";
      var ql = q.toLowerCase();
      var list = [];
      if (ql === "") list.push({ name: "", label: "No job", none: true });
      jobChoices.forEach(function (j) {
        if (ql === "" || j.text.toLowerCase().indexOf(ql) !== -1) list.push({ name: j.text, label: j.text, id: j.id });
      });
      if (ql !== "") {
        var known = jobByName(q);
        if (known && known.archived) list.push({ name: known.text, label: known.text, id: known.id, note: "archived — picking it brings it back" });
        else if (!known) list.push({ name: q, label: "New job “" + q + "”", create: true });
      }
      return list;
    }

    function render() {
      var m = el();
      if (!input || m.hidden) return;
      rows = buildRows();
      var current = jobByName(input.value);
      var currentName = current ? current.text : (cleanJobName(input.value) === "" ? "" : null);
      if (active >= rows.length) active = rows.length - 1;
      m.innerHTML = "";
      rows.forEach(function (r, i) {
        var li = document.createElement("li");
        li.id = "jobopt-" + i;
        li.className = "jobopt" + (r.none ? " none" : "") + (r.create ? " create" : "") + (i === active ? " active" : "");
        li.setAttribute("role", "option");
        var sel = !r.create && currentName !== null && r.name === currentName;
        li.setAttribute("aria-selected", sel ? "true" : "false");
        if (r.name) li.dataset.job = r.name;
        if (r.create) {
          li.appendChild(icon("plus"));
        } else {
          var dot = document.createElement("span");
          dot.className = "dot";
          if (r.id) tintJob(dot, r.id);
          li.appendChild(dot);
        }
        var n = document.createElement("span");
        n.className = "jn";
        n.textContent = r.label;
        li.appendChild(n);
        if (r.note) {
          var note = document.createElement("span");
          note.className = "note";
          note.textContent = r.note;
          li.appendChild(note);
        }
        if (sel) { var ck = icon("check"); ck.classList.add("ck"); li.appendChild(ck); }
        li.addEventListener("mousedown", function (e) { e.preventDefault(); }); // keep focus in the box
        li.addEventListener("mousemove", function () { if (active !== i) setActive(i); });
        li.addEventListener("click", function () { pick(i); });
        m.appendChild(li);
      });
      if (jobChoices.length === 0 && !filtering) {
        var hint = document.createElement("li");
        hint.className = "hint";
        hint.setAttribute("role", "presentation");
        hint.textContent = "No jobs yet — type a name to start one";
        m.appendChild(hint);
      }
      if (active >= 0) input.setAttribute("aria-activedescendant", "jobopt-" + active);
      else input.removeAttribute("aria-activedescendant");
      place();
    }

    function setActive(i) {
      var m = el();
      var prev = m.querySelector(".jobopt.active");
      if (prev) prev.classList.remove("active");
      active = i;
      var li = $("jobopt-" + i);
      if (li) {
        li.classList.add("active");
        li.scrollIntoView({ block: "nearest" });
        input.setAttribute("aria-activedescendant", li.id);
      } else {
        input.removeAttribute("aria-activedescendant");
      }
    }

    // Under the box, or above it when there isn't room below.
    function place() {
      var m = el();
      if (!wrap || m.hidden) return;
      var r = wrap.getBoundingClientRect();
      var vw = document.documentElement.clientWidth, vh = window.innerHeight;
      var w = Math.min(Math.max(r.width, 240), vw - 16);
      m.style.width = w + "px";
      m.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + "px";
      var below = vh - r.bottom - 12, above = r.top - 12;
      if (below < 180 && above > below) {
        m.style.top = "";
        m.style.bottom = (vh - r.top + 6) + "px";
        m.style.maxHeight = Math.min(320, above) + "px";
      } else {
        m.style.bottom = "";
        m.style.top = (r.bottom + 6) + "px";
        m.style.maxHeight = Math.min(320, below) + "px";
      }
    }

    function open(inp, filter) {
      if (input !== inp) close();
      input = inp;
      wrap = inp._jobWrap;
      opts = inp._jobOpts || {};
      filtering = !!filter;
      el().hidden = false;
      input.setAttribute("aria-expanded", "true");
      if (wrap) wrap.classList.add("open");
      if (!filter) {
        // start on the job that's already chosen, like a select
        var cur = jobByName(input.value);
        rows = buildRows();
        active = -1;
        for (var i = 0; i < rows.length; i++) if (rows[i].name === (cur ? cur.text : "")) { active = i; break; }
      } else {
        active = -1;
      }
      render();
      if (active >= 0) setActive(active);
    }

    function close() {
      var m = el();
      if (input) {
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
      }
      if (wrap) wrap.classList.remove("open");
      m.hidden = true;
      m.innerHTML = "";
      rows = [];
      active = -1;
    }

    function pick(i) {
      var r = rows[i];
      var inp = input, o = opts;
      if (!r || !inp) return;
      close();
      picking = true;
      inp.value = r.name;
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      picking = false;
      if (o.next) o.next(); else inp.focus();
    }

    function move(step) {
      if (!rows.length) return;
      var i = active + step;
      if (i < 0) i = rows.length - 1;
      if (i >= rows.length) i = 0;
      setActive(i);
    }

    function attach(inp, w, o) {
      inp._jobWrap = w;
      inp._jobOpts = o || {};
      inp.setAttribute("role", "combobox");
      inp.setAttribute("aria-autocomplete", "list");
      inp.setAttribute("aria-haspopup", "listbox");
      inp.setAttribute("aria-expanded", "false");
      inp.setAttribute("aria-controls", "jobMenu");
      w.classList.add("haspick");

      var t = document.createElement("button");
      t.type = "button";
      t.className = "jobtoggle";
      t.tabIndex = -1; // the box itself is the keyboard stop; ↓ opens it
      t.setAttribute("aria-label", "Show all jobs");
      t.appendChild(icon("chevron"));
      t.addEventListener("mousedown", function (e) { e.preventDefault(); });
      t.addEventListener("click", function () {
        if (isOpenFor(inp)) { close(); return; }
        inp.focus();
        open(inp, false);
      });
      w.appendChild(t);

      inp.addEventListener("click", function () { if (!isOpenFor(inp)) open(inp, false); });
      inp.addEventListener("input", function () {
        if (picking) return;
        if (isOpenFor(inp) && filtering) render(); else open(inp, true);
      });
      inp.addEventListener("blur", function () { if (input === inp) close(); });
      // registered before any other key handler on the box, so a key the
      // menu uses stops here
      inp.addEventListener("keydown", function (e) {
        var isOpen = isOpenFor(inp);
        var handled = false;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          if (e.altKey) { if (isOpen) close(); else open(inp, false); }
          else if (!isOpen) { open(inp, false); if (active < 0) setActive(0); }
          else move(e.key === "ArrowDown" ? 1 : -1);
          handled = true;
        } else if (e.key === "Enter" && isOpen && active >= 0) {
          pick(active);
          handled = true;
        } else if (e.key === "Escape" && isOpen) {
          close();
          handled = true;
        } else if (e.key === "Tab" && isOpen) {
          close();
        } else if (e.key === "Enter" && isOpen) {
          close(); // nothing highlighted: the box's own Enter carries on
        }
        if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
      });
    }

    window.addEventListener("resize", place);
    document.addEventListener("scroll", function (e) {
      if (el().hidden) return;
      if (e.target === el()) return; // scrolling the menu itself
      place();
    }, true);

    return {
      attach: attach,
      open: open,
      close: close,
      render: render,
      get input() { return el().hidden ? null : input; }
    };
  })();

  // The small job tag on an entry; clicking it opens everything on that job.
  function jobPill(entry) {
    var j = jobById(entry.job);
    if (!j) return null;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "jobpill";
    tintJob(b, j.id);
    b.appendChild(icon("job"));
    var n = document.createElement("span");
    n.className = "jn";
    n.textContent = j.text;
    b.appendChild(n);
    b.dataset.tip = "Job: " + j.text + " — click to see all its work";
    b.setAttribute("aria-label", "Open job " + j.text);
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      openJob(j.id);
    });
    return b;
  }

  function openJob(id) {
    if (!jobById(id)) return;
    currentJob = id;
    setView("job");
  }

  function items() {
    if (!data[currentDate]) data[currentDate] = [];
    return data[currentDate];
  }

  function entryCount(iso) { return (data[iso] || []).length; }

  // One clickable bar per day; heights scale to the busiest day shown.
  // A mouse and touch shortcut only: the bars stay out of the Tab order and
  // away from screen readers, since Recent days, the arrows and the date
  // picker reach every day already (14 tiny tab stops helped nobody).
  function fillBars(strip, days, currentIso, maxH) {
    strip.innerHTML = "";
    strip.setAttribute("aria-hidden", "true");
    var max = 1;
    days.forEach(function (d) { max = Math.max(max, entryCount(d)); });
    days.forEach(function (d) {
      var n = entryCount(d);
      var b = document.createElement("button");
      b.className = (n > 0 ? "hit" : "") + (d === currentIso ? " cur" : "");
      b.style.height = (n > 0 ? Math.round(4 + (maxH - 4) * n / max) : 3) + "px";
      b.dataset.tip = niceDay(d) + " — " +
        (n === 0 ? "no entries" : n + (n === 1 ? " entry" : " entries")) + " · click to open";
      b.setAttribute("aria-label", "Open " + prettyDate(d));
      b.tabIndex = -1;
      b.addEventListener("click", function () {
        currentDate = d;
        editingId = null;
        setView("day");
      });
      strip.appendChild(b);
    });
  }

  // Entries stagger in when a day is opened, but not on edits within it.
  var lastRenderKey = null;
  var staggerNext = false;

  function setView(v) {
    view = v;
    weekAdding = null;
    if (v !== "job" && v !== "tag") setPref(VIEW_KEY, v);
    editingId = null;
    render();
  }

  function render() {
    hideTip();
    if (view === "job" && !jobById(currentJob)) view = "day"; // its job was deleted
    if (view === "tag" && !currentTag) view = "day";
    $("datePick").value = currentDate;
    var renderKey = view + "|" + (view === "job" ? currentJob : view === "tag" ? currentTag : currentDate);
    staggerNext = renderKey !== lastRenderKey;
    lastRenderKey = renderKey;

    var tabs = document.querySelectorAll("#viewTabs button");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle("active", tabs[i].dataset.view === view);
    }

    var unit = view === "week" ? "week" : view === "month" ? "month" : "day";
    $("prevDay").dataset.tip = "Previous " + unit + " — shortcut: ←";
    $("nextDay").dataset.tip = "Next " + unit + " — shortcut: →";
    $("todayBtn").disabled = currentDate === todayISO();
    var inJob = view === "job";
    var inTag = view === "tag";
    var inColl = inJob || inTag; // a job or a tag: a collection, not a stretch of dates
    document.body.setAttribute("data-view", view);
    var jc = inJob ? jobColor(currentJob) : "";
    if (jc) document.body.style.setProperty("--jobc", jc); else document.body.style.removeProperty("--jobc");
    $("prevDay").classList.toggle("gone", inColl);
    $("nextDay").classList.toggle("gone", inColl);
    $("prevDay").disabled = $("nextDay").disabled = inColl;
    $("navDate").disabled = inColl;
    $("navDate").dataset.tip = inJob ? "Every entry logged against this job"
      : inTag ? "Every entry tagged #" + currentTag + ", across all jobs" : "Pick a date from the calendar";
    $("todayBtn").style.display = inColl ? "none" : "";
    $("logJobBtn").style.display = inJob ? "" : "none";
    var printNoun = inJob ? "job" : inTag ? "tag" : view;
    $("printBtn").dataset.tip = "Print this " + printNoun + " as a tidy report, or save it as a PDF — shortcut: Ctrl+P";

    // The heading names the view; the navigator below it owns the date.
    if (inJob) {
      $("dayTitle").textContent = "Job";
      $("navDate").textContent = jobById(currentJob).text;
      $("copyDayLabel").textContent = "Copy job";
    } else if (inTag) {
      $("dayTitle").textContent = "Tag";
      $("navDate").textContent = "#" + currentTag;
      $("copyDayLabel").textContent = "Copy tag";
    } else if (view === "week") {
      $("dayTitle").textContent = "Weekly Overview";
      $("navDate").textContent = weekLabel(currentDate).replace("Week of ", "");
      $("copyDayLabel").textContent = "Copy week";
    } else if (view === "month") {
      $("dayTitle").textContent = "Monthly Calendar";
      $("navDate").textContent = monthLabel(currentDate);
      $("copyDayLabel").textContent = "Copy month";
    } else {
      $("dayTitle").textContent = "Daily Log";
      $("navDate").textContent = dayHeading(currentDate);
      $("copyDayLabel").textContent = "Copy day";
    }

    // the accessible name leads with the visible heading, then what clicking does
    $("navDate").setAttribute("aria-label", $("navDate").textContent + (inColl ? "" : " — choose a date"));
    $("logPanel").style.display = view === "day" ? "" : "none";
    $("weekView").style.display = view === "week" ? "" : "none";
    $("monthView").style.display = view === "month" ? "" : "none";
    $("jobView").style.display = inJob ? "" : "none";
    $("tagView").style.display = inTag ? "" : "none";

    if (view === "day") renderDay();
    if (view === "week") renderWeek();
    if (view === "month") renderMonth();
    if (inJob) renderJob();
    if (inTag) renderTag();

    renderSidebar();
    renderJobs();
    renderTags();
    renderBackupStatus();
    renderWishlist();
    renderRecurring();
    markScrollable();
  }

  // Recent days scrolls once there is enough history; without a cue the
  // half-visible row at the fold just looks like a clipping bug.
  function markScrollable() {
    var ul = $("dayList");
    var grow = ul.parentNode;
    grow.classList.toggle("scrolls", ul.scrollHeight > ul.clientHeight + 1);
  }

  function renderDay() {
    var list = data[currentDate] || [];

    // stat tiles: the open day, its week, its month, and a 14-day chart
    var weekN = 0;
    var ws = weekStart(currentDate);
    for (var w = 0; w < 7; w++) weekN += entryCount(shiftDay(ws, w));
    var md = dateObj(currentDate);
    var dim = new Date(md.getFullYear(), md.getMonth() + 1, 0).getDate();
    var monthN = 0;
    for (var dn = 1; dn <= dim; dn++) monthN += entryCount(isoOf(new Date(md.getFullYear(), md.getMonth(), dn)));
    $("statToday").textContent = list.length;
    $("statWeek").textContent = weekN;
    $("statMonth").textContent = monthN;
    var days14 = [];
    for (var b = 13; b >= 0; b--) days14.push(shiftDay(currentDate, -b));
    fillBars($("actStrip"), days14, currentDate, 20);

    var ol = $("itemList");
    ol.classList.toggle("stagger", staggerNext);
    ol.innerHTML = "";
    list.forEach(function (item, idx) {
      ol.appendChild(item.id === editingId ? buildEditor(item, currentDate) : buildEntry(item, idx, currentDate));
    });

    renderDue();
    renderPhrases();
    // an empty today greets you; any other empty day just says so
    var hour = new Date().getHours();
    $("emptyTitle").textContent = currentDate !== todayISO() ? "Nothing logged for this day yet"
      : hour < 12 ? "Good morning — what's first today?"
      : hour < 17 ? "Good afternoon — what have you done so far?"
      : "Good evening — what did you get done today?";
    $("sheet").style.display = list.length === 0 ? "none" : "";
    $("emptyMsg").style.display = list.length === 0 ? "" : "none";
    $("clearDay").style.display = list.length === 0 ? "none" : "";
  }

  function renderWeek() {
    var wrap = $("weekView");
    wrap.innerHTML = "";
    var ws = weekStart(currentDate);

    var total = 0, daysWith = 0;
    for (var c = 0; c < 7; c++) {
      var n = (data[shiftDay(ws, c)] || []).length;
      total += n;
      if (n > 0) daysWith++;
    }
    var sum = document.createElement("div");
    sum.className = "view-sum";
    var sumText = document.createElement("span");
    sumText.textContent = total === 0 ? "Nothing logged this week yet" :
      total + (total === 1 ? " entry" : " entries") + " across " +
      daysWith + (daysWith === 1 ? " day" : " days") + " this week";
    sum.appendChild(sumText);
    var weekDays = [];
    for (var wd2 = 0; wd2 < 7; wd2++) weekDays.push(shiftDay(ws, wd2));
    var strip = document.createElement("div");
    strip.className = "actstrip";
    fillBars(strip, weekDays, todayISO(), 14);
    sum.appendChild(strip);
    wrap.appendChild(sum);

    for (var i = 0; i < 7; i++) {
      (function (d) {
        var list = data[d] || [];
        var isToday = d === todayISO();
        var card = document.createElement("div");
        card.className = "wday" + (isToday ? " today" : "") +
          (list.length === 0 && !isToday ? " vacant" : "");
        var dd = dateObj(d);

        // calendar-style date chip on the left
        var chip = document.createElement("div");
        chip.className = "wchip";
        chip.addEventListener("click", function () {
          currentDate = d;
          setView("day");
        });
        var wd = document.createElement("span");
        wd.className = "wd";
        wd.textContent = DOW[dd.getDay()];
        var wn = document.createElement("span");
        wn.className = "wn";
        wn.textContent = dd.getDate();
        chip.appendChild(wd);
        chip.appendChild(wn);
        card.appendChild(chip);

        var main = document.createElement("div");
        main.className = "wday-main";

        var head = document.createElement("div");
        head.className = "wday-head";
        var btn = document.createElement("button");
        btn.textContent = LONGDOW[dd.getDay()];
        btn.dataset.tip = "Open " + prettyDate(d);
        btn.addEventListener("click", function () {
          currentDate = d;
          setView("day");
        });
        head.appendChild(btn);
        var sub = document.createElement("span");
        sub.className = "wsub";
        sub.textContent = dd.getDate() + " " + MON[dd.getMonth()];
        head.appendChild(sub);
        if (list.length > 0) {
          var count = document.createElement("span");
          count.className = "count";
          count.textContent = list.length;
          head.appendChild(count);
        }
        var plus = document.createElement("button");
        plus.type = "button";
        plus.className = "wadd";
        plus.textContent = "+";
        plus.dataset.tip = "Add an entry to " + LONGDOW[dd.getDay()] + " without leaving the week";
        plus.setAttribute("aria-label", "Add an entry to " + prettyDate(d));
        plus.addEventListener("click", function () {
          weekAdding = weekAdding === d ? null : d;
          weekAddFocus = true;
          render();
        });
        head.appendChild(plus);
        main.appendChild(head);

        if (list.length > 0) {
          var ul = document.createElement("ul");
          var weekIds = list.map(function (it) { return it.id; });
          list.forEach(function (it) { ul.appendChild(buildMiniEntry(it, d, true, weekIds)); });
          main.appendChild(ul);
        } else {
          var none = document.createElement("div");
          none.className = "none";
          none.textContent = "no entries";
          main.appendChild(none);
        }

        if (weekAdding === d) main.appendChild(buildWeekAdd(d, dd));
        card.appendChild(main);
        card.dataset.day = d;
        makeDropTarget(card, function () { return d; });
        wrap.appendChild(card);
      })(shiftDay(ws, i));
    }
  }

  // Quick add inside a Week card: log on that day without switching views.
  // It uses the job set in the Day view's Job box, and says so.
  var weekAdding = null;   // the day whose card has its add box open
  var weekAddFocus = false;
  function buildWeekAdd(d, dd) {
    var row = document.createElement("div");
    row.className = "waddrow";
    var input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.maxLength = TEXT_MAX;
    var jobText = cleanJobName($("newJob").value);
    var known = jobByName(jobText);
    input.placeholder = "Add to " + LONGDOW[dd.getDay()] + (jobText ? " · " + (known ? known.text : jobText) : "") + "…";
    input.setAttribute("aria-label", "New entry for " + prettyDate(d));
    var go = document.createElement("button");
    go.type = "button";
    go.textContent = "Add";
    function add() {
      var v = input.value.trim();
      if (v === "") { input.focus(); return; }
      var entry = { id: newId(), text: v };
      var jid = useJob($("newJob").value);
      if (jid) entry.job = jid;
      if (!data[d]) data[d] = [];
      data[d].push(entry);
      save();
      weekAddFocus = true; // stay open for the next one
      render();
    }
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); add(); }
      if (e.key === "Escape") { e.preventDefault(); weekAdding = null; render(); }
    });
    go.addEventListener("click", add);
    row.appendChild(input);
    row.appendChild(go);
    if (weekAddFocus) {
      weekAddFocus = false;
      setTimeout(function () { input.focus(); }, 0);
    }
    return row;
  }

  function renderMonth() {
    var grid = $("monthGrid");
    grid.innerHTML = "";
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach(function (h) {
      var el = document.createElement("div");
      el.className = "mhead";
      el.textContent = h;
      grid.appendChild(el);
    });

    var d = dateObj(currentDate);
    var first = new Date(d.getFullYear(), d.getMonth(), 1);
    var blanks = (first.getDay() + 6) % 7;
    var daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();

    var total = 0, daysWith = 0;
    for (var c = 1; c <= daysInMonth; c++) {
      var cn = (data[isoOf(new Date(d.getFullYear(), d.getMonth(), c))] || []).length;
      total += cn;
      if (cn > 0) daysWith++;
    }
    $("monthSum").textContent = total === 0 ?
      "Nothing logged in " + monthLabel(currentDate) + " yet" :
      total + (total === 1 ? " entry" : " entries") + " across " +
      daysWith + (daysWith === 1 ? " day" : " days") + " in " + monthLabel(currentDate);

    for (var b = 0; b < blanks; b++) {
      var blank = document.createElement("div");
      blank.className = "mcell blank";
      grid.appendChild(blank);
    }
    for (var day = 1; day <= daysInMonth; day++) {
      (function (iso) {
        var list = data[iso] || [];
        var cell = document.createElement("button");
        var cdow = dateObj(iso).getDay();
        cell.className = "mcell" + (iso === todayISO() ? " today" : "") +
          (cdow === 0 || cdow === 6 ? " wknd" : "") +
          (list.length >= 4 ? " d3" : list.length >= 2 ? " d2" : list.length === 1 ? " d1" : "");
        // jobs worked that day, busiest first, for the cell line and tooltip
        var perJob = {}, jobOrder = [];
        list.forEach(function (it) {
          if (!jobById(it.job)) return;
          if (!perJob[it.job]) { perJob[it.job] = 0; jobOrder.push(it.job); }
          perJob[it.job]++;
        });
        jobOrder.sort(function (a, b) { return perJob[b] - perJob[a]; });
        var jobTip = jobOrder.map(function (id) { return jobById(id).text + " " + perJob[id]; }).join(", ");
        if (jobOrder.length) tintJob(cell, jobOrder[0]); // the day is shaded in its busiest job's colour
        cell.dataset.tip = (list.length ? list.length + " entr" + (list.length === 1 ? "y" : "ies") : "No entries") +
          (jobTip ? " · " + jobTip : "") + " — click to open the day";

        var dnum = document.createElement("div");
        dnum.className = "dnum";
        var n = document.createElement("span");
        n.textContent = dateObj(iso).getDate();
        dnum.appendChild(n);
        if (list.length > 0) {
          var count = document.createElement("span");
          count.className = "count";
          count.textContent = list.length;
          dnum.appendChild(count);
        }
        cell.appendChild(dnum);

        if (jobOrder.length) {
          var mj = document.createElement("div");
          mj.className = "mjobs";
          tintJob(mj, jobOrder[0]);
          mj.appendChild(icon("job"));
          var mjn = document.createElement("span");
          mjn.className = "jn";
          mjn.textContent = jobById(jobOrder[0]).text;
          mj.appendChild(mjn);
          if (jobOrder.length > 1) {
            var mjm = document.createElement("span");
            mjm.className = "jm";
            mjm.textContent = "+" + (jobOrder.length - 1);
            mj.appendChild(mjm);
          }
          cell.appendChild(mj);
          // how the day split between jobs (job-less entries in grey)
          var bar = document.createElement("div");
          bar.className = "mbar";
          bar.setAttribute("aria-hidden", "true");
          var loose = list.length - jobOrder.reduce(function (n, id) { return n + perJob[id]; }, 0);
          jobOrder.forEach(function (id) {
            var seg = document.createElement("span");
            seg.style.flex = String(perJob[id]);
            tintJob(seg, id);
            bar.appendChild(seg);
          });
          if (loose > 0) {
            var rest = document.createElement("span");
            rest.style.flex = String(loose);
            bar.appendChild(rest);
          }
          cell.appendChild(bar);
        }

        list.slice(0, 2).forEach(function (it) {
          var snip = document.createElement("div");
          snip.className = "snip";
          snip.textContent = it.text;
          cell.appendChild(snip);
        });
        if (list.length > 2) {
          var more = document.createElement("div");
          more.className = "snip";
          more.textContent = "+" + (list.length - 2) + " more";
          cell.appendChild(more);
        }

        cell.addEventListener("click", function () {
          currentDate = iso;
          setView("day");
        });
        cell.dataset.day = iso;
        makeDropTarget(cell, function () { return iso; });
        grid.appendChild(cell);
      })(isoOf(new Date(d.getFullYear(), d.getMonth(), day)));
    }
    // pad the final row so the printed grid stays rectangular
    var used = (blanks + daysInMonth) % 7;
    for (var t2 = used === 0 ? 0 : 7 - used; t2 > 0; t2--) {
      var tail = document.createElement("div");
      tail.className = "mcell blank";
      grid.appendChild(tail);
    }
  }

  // Everything logged against one job, oldest day first — the order an
  // invoice reads in.
  function renderJob() {
    var wrap = $("jobView");
    wrap.innerHTML = "";
    var job = jobById(currentJob);
    var st = jobStats()[currentJob] || { n: 0, days: [], first: null, last: null };
    var days = st.days.slice().sort();

    var stats = document.createElement("div");
    stats.className = "stats";
    function stat(value, label, tipText) {
      var el = document.createElement("div");
      el.className = "stat";
      el.dataset.tip = tipText;
      var sn = document.createElement("span");
      sn.className = "sn";
      sn.textContent = value;
      var sl = document.createElement("span");
      sl.className = "sl";
      sl.textContent = label;
      el.appendChild(sn);
      el.appendChild(sl);
      stats.appendChild(el);
    }
    function shortDate(iso) {
      var dd = dateObj(iso);
      return dd.getDate() + " " + MON[dd.getMonth()];
    }
    if (job.archived) {
      var note = document.createElement("div");
      note.className = "archnote";
      note.appendChild(icon("archive"));
      var nt = document.createElement("span");
      nt.textContent = "Archived — this job is hidden from the Jobs list and the job boxes. Everything on it is still here.";
      note.appendChild(nt);
      var rb = document.createElement("button");
      rb.type = "button";
      rb.textContent = "Restore";
      rb.dataset.tip = "Put this job back in the Jobs list";
      rb.addEventListener("click", function () { setArchived(job.id, false); });
      note.appendChild(rb);
      wrap.appendChild(note);
    }
    stat(st.n, "Entries", "Entries logged against " + job.text);
    stat(days.length, days.length === 1 ? "Day worked" : "Days worked", "Days with at least one entry on this job");
    stat(st.last ? shortDate(st.last) : "—", "Last logged",
      st.last ? "Most recent work: " + prettyDate(st.last) : "Nothing logged yet");
    wrap.appendChild(stats);

    // what's still to do on this job sits above what's been done
    var todo = wishlist.filter(function (it) { return it.job === currentJob; });
    var reps = recurring.filter(function (it) { return it.job === currentJob; });
    if (todo.length || reps.length) {
      var q = document.createElement("div");
      q.className = "jobq";
      function queueCol(kind, title, items, glyph, sendTip) {
        if (!items.length) return;
        var col = document.createElement("div");
        col.className = "jobq-col";
        var h = document.createElement("h3");
        h.textContent = title;
        var c = document.createElement("span");
        c.className = "count";
        c.textContent = items.length;
        h.appendChild(c);
        col.appendChild(h);
        var ul = document.createElement("ul");
        items.forEach(function (it) {
          var li = document.createElement("li");
          var g = document.createElement("span");
          g.className = "qg";
          g.textContent = glyph;
          g.setAttribute("aria-hidden", "true");
          var t = document.createElement("span");
          t.className = "qt";
          t.textContent = it.text;
          var b = document.createElement("button");
          b.appendChild(icon("send"));
          b.dataset.tip = sendTip + " (" + niceDay(currentDate) + ")";
          b.setAttribute("aria-label", sendTip + ": " + it.text);
          b.addEventListener("click", function () { sendQueueItem(kind, it.id, currentDate); });
          li.appendChild(g);
          li.appendChild(t);
          li.appendChild(b);
          ul.appendChild(li);
        });
        col.appendChild(ul);
        q.appendChild(col);
      }
      queueCol("w", "Wishlist", todo, "⣿", "Log on open day");
      queueCol("r", "Recurring", reps, "⟳", "Log on open day, keep in Recurring");
      wrap.appendChild(q);
    }

    if (days.length === 0) {
      var empty = document.createElement("div");
      empty.className = "empty";
      empty.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS.job + '</svg>';
      var e1 = document.createElement("p");
      e1.className = "e1";
      e1.textContent = "Nothing logged against this job yet";
      var e2 = document.createElement("p");
      e2.className = "e2";
      e2.textContent = todo.length || reps.length
        ? "Log an item above with ↳, or click “Log Work on This Job”."
        : "Click “Log Work on This Job” above — new entries will go against it.";
      empty.appendChild(e1);
      empty.appendChild(e2);
      wrap.appendChild(empty);
      return;
    }

    var sum = document.createElement("div");
    sum.className = "view-sum";
    var sumText = document.createElement("span");
    sumText.textContent = st.first === st.last ? prettyDate(st.first)
      : prettyDate(st.first) + " – " + prettyDate(st.last);
    sum.appendChild(sumText);
    wrap.appendChild(sum);

    collectionCards(wrap, days, function (it) { return it.job === currentJob; }, false);
  }

  // The Job and Tag views: one card per day, with just that day's entries
  // that belong (keep), as compact rows that edit, drag and reorder.
  function collectionCards(wrap, days, keep, showPill) {
    days.forEach(function (d) {
      var list = (data[d] || []).filter(keep);
      if (!list.length) return;
      var dd = dateObj(d);
      var card = document.createElement("div");
      card.className = "wday" + (d === todayISO() ? " today" : "");

      var chip = document.createElement("div");
      chip.className = "wchip";
      chip.dataset.tip = "Open " + prettyDate(d);
      chip.addEventListener("click", function () { currentDate = d; setView("day"); });
      var wd = document.createElement("span");
      wd.className = "wd";
      wd.textContent = MON[dd.getMonth()];
      var wn = document.createElement("span");
      wn.className = "wn";
      wn.textContent = dd.getDate();
      chip.appendChild(wd);
      chip.appendChild(wn);
      card.appendChild(chip);

      var main = document.createElement("div");
      main.className = "wday-main";
      var head = document.createElement("div");
      head.className = "wday-head";
      var btn = document.createElement("button");
      btn.textContent = LONGDOW[dd.getDay()];
      btn.dataset.tip = "Open " + prettyDate(d);
      btn.addEventListener("click", function () { currentDate = d; setView("day"); });
      head.appendChild(btn);
      var sub = document.createElement("span");
      sub.className = "wsub";
      sub.textContent = dd.getDate() + " " + MON[dd.getMonth()] + " " + dd.getFullYear();
      head.appendChild(sub);
      var count = document.createElement("span");
      count.className = "count";
      count.textContent = list.length;
      head.appendChild(count);
      main.appendChild(head);

      var ul = document.createElement("ul");
      var jobIds = list.map(function (it) { return it.id; });
      list.forEach(function (it) { ul.appendChild(buildMiniEntry(it, d, showPill, jobIds)); });
      main.appendChild(ul);
      card.appendChild(main);
      wrap.appendChild(card);
    });
  }

  // Everything tagged with one #tag, across every job, newest day last.
  function renderTag() {
    var wrap = $("tagView");
    wrap.innerHTML = "";
    var st = tagStats()[currentTag];
    var days = st ? st.days.slice().sort() : [];
    var keep = function (it) { return hasTag(it, currentTag); };
    var perJob = {};
    days.forEach(function (d) {
      (data[d] || []).forEach(function (it) { if (keep(it) && jobById(it.job)) perJob[it.job] = 1; });
    });
    var nJobs = Object.keys(perJob).length;

    var stats = document.createElement("div");
    stats.className = "stats";
    [[st ? st.n : 0, "Entries", "Entries tagged #" + currentTag],
     [days.length, days.length === 1 ? "Day" : "Days", "Days with at least one entry tagged #" + currentTag],
     [nJobs, nJobs === 1 ? "Job" : "Jobs", "Jobs with work tagged #" + currentTag]].forEach(function (v) {
      var el = document.createElement("div");
      el.className = "stat";
      el.dataset.tip = v[2];
      var sn = document.createElement("span");
      sn.className = "sn";
      sn.textContent = v[0];
      var sl = document.createElement("span");
      sl.className = "sl";
      sl.textContent = v[1];
      el.appendChild(sn);
      el.appendChild(sl);
      stats.appendChild(el);
    });
    wrap.appendChild(stats);

    if (!days.length) {
      var empty = document.createElement("div");
      empty.className = "empty";
      var e1 = document.createElement("p");
      e1.className = "e1";
      e1.textContent = "Nothing is tagged #" + currentTag + " any more";
      var e2 = document.createElement("p");
      e2.className = "e2";
      e2.textContent = "Type #" + currentTag + " in an entry to tag it.";
      empty.appendChild(e1);
      empty.appendChild(e2);
      wrap.appendChild(empty);
      return;
    }
    var sum = document.createElement("div");
    sum.className = "view-sum";
    var sumText = document.createElement("span");
    sumText.textContent = st.first === st.last ? prettyDate(st.first) : prettyDate(st.first) + " – " + prettyDate(st.last);
    sum.appendChild(sumText);
    wrap.appendChild(sum);
    collectionCards(wrap, days, keep, true);
  }

  // The Tags list in the side panel: every tag in use, busiest first.
  function renderTags() {
    var box = $("tagList");
    box.innerHTML = "";
    var st = tagStats();
    var tags = tagsByUse();
    $("tagCount").textContent = tags.length ? String(tags.length) : "";
    if (!tags.length) {
      var none = document.createElement("span");
      none.className = "nothing";
      none.textContent = "No tags yet — type #install, #admin… in any entry";
      box.appendChild(none);
      return;
    }
    tags.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tagchip" + (view === "tag" && currentTag === t ? " current" : "");
      b.dataset.tag = t;
      b.dataset.tip = "Every entry tagged #" + t + " — " + plural(st[t].n, "entry", "entries") + ", across all jobs";
      if (view === "tag" && currentTag === t) b.setAttribute("aria-current", "true");
      var n = document.createElement("span");
      n.className = "tn";
      n.textContent = "#" + t;
      var c = document.createElement("span");
      c.className = "tc";
      c.textContent = st[t].n;
      var hint = document.createElement("span");
      hint.className = "sr-only";
      hint.textContent = st[t].n === 1 ? " entry" : " entries";
      b.appendChild(n);
      b.appendChild(document.createTextNode(" "));
      b.appendChild(c);
      b.appendChild(hint);
      b.addEventListener("click", function () { openTag(t); });
      box.appendChild(b);
    });
  }

  // Entries drag onto another day (Recent days, a Week card, a Month cell)
  // to move there, or onto a job in the sidebar to link them.
  var draggingEntry = null; // id of the entry being dragged, for reordering
  function makeEntryDraggable(li, item) {
    li.draggable = true;
    li.addEventListener("dragstart", function (e) {
      e.dataTransfer.setData("text/plain", "e:" + item.id);
      e.dataTransfer.effectAllowed = "linkMove"; // move onto a day, link onto a job
      draggingEntry = item.id;
      li.classList.add("dragging");
    });
    li.addEventListener("dragend", function () {
      draggingEntry = null;
      li.classList.remove("dragging");
    });
  }

  // ---------- reordering a day ----------
  // Entries are moved relative to each other ("put this one above / below
  // that one"), so the same code works for the Day view's full list, a Week
  // card, and the Job view — which shows only part of each day. The order is
  // what copy, export and every view use, so it's saved like any change.
  function placeEntry(day, id, targetId, after) {
    var list = data[day] || [];
    var from = list.findIndex(function (it) { return it.id === id; });
    if (from === -1 || id === targetId) return false;
    var moving = list.splice(from, 1)[0];
    var at = list.findIndex(function (it) { return it.id === targetId; });
    if (at === -1) { list.splice(from, 0, moving); return false; }
    var to = at + (after ? 1 : 0);
    list.splice(to, 0, moving);
    if (to === from) return false; // dropped where it already was
    save();
    render();
    return true;
  }

  // One step up or down among the entries a view shows (`ids`, in order).
  function stepEntry(day, id, ids, dir) {
    var i = ids.indexOf(id);
    var j = i + dir;
    if (i === -1 || j < 0 || j >= ids.length) return false;
    return placeEntry(day, id, ids[j], dir > 0);
  }

  // Dropping a dragged entry on another entry of the same day reorders:
  // the top half of a row means "above it", the bottom half "below it".
  // Drags from elsewhere (other days, the lists) bubble on to the day itself.
  function makeReorderTarget(li, day, item) {
    function sameDay() {
      return draggingEntry && draggingEntry !== item.id &&
        (data[day] || []).some(function (it) { return it.id === draggingEntry; });
    }
    function below(e) {
      var r = li.getBoundingClientRect();
      return e.clientY > r.top + r.height / 2;
    }
    function clear() { li.classList.remove("drop-before", "drop-after"); }
    li.addEventListener("dragover", function (e) {
      if (!sameDay()) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      var after = below(e);
      li.classList.toggle("drop-after", after);
      li.classList.toggle("drop-before", !after);
    });
    li.addEventListener("dragleave", function (e) {
      if (!li.contains(e.relatedTarget)) clear();
    });
    li.addEventListener("drop", function (e) {
      if (!sameDay()) return;
      e.preventDefault();
      e.stopPropagation();
      clear();
      placeEntry(day, draggingEntry, item.id, below(e));
    });
  }

  // After a keyboard or button move, keep focus with the entry that moved.
  // Views that aren't showing keep their old rows in the page, so pick the
  // visible copy of the entry.
  function refocusEntry(id, selector) {
    var rows = document.querySelectorAll('li[data-id="' + id + '"]');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].offsetParent === null) continue;
      var target = rows[i].querySelector(selector) || rows[i].querySelector(".num, .mgrip");
      if (target && target.offsetParent !== null) { target.focus(); return; }
    }
  }

  // Keyboard: a focused handle moves its entry with up / down.
  function reorderKeys(handle, day, item, ids, selector) {
    handle.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      if (stepEntry(day, item.id, ids, e.key === "ArrowUp" ? -1 : 1)) refocusEntry(item.id, selector);
    });
  }

  // Touch screens can't drag and drop, so they get up / down buttons.
  function buildMover(day, item, ids) {
    var idx = ids.indexOf(item.id);
    var mover = document.createElement("span");
    mover.className = "mover";
    [["up", "▲", -1, "Move up"], ["down", "▼", 1, "Move down"]].forEach(function (m) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = m[0];
      b.textContent = m[1];
      b.setAttribute("aria-label", m[3]);
      b.disabled = m[2] < 0 ? idx === 0 : idx === ids.length - 1;
      b.addEventListener("click", function () {
        if (stepEntry(day, item.id, ids, m[2])) refocusEntry(item.id, ".mover ." + m[0]);
      });
      mover.appendChild(b);
    });
    return mover;
  }

  function entryButtons(item) {
    var edit = document.createElement("button");
    edit.className = "icon edit";
    edit.dataset.tip = "Edit — text, job or date. Double-clicking the text works too";
    edit.setAttribute("aria-label", "Edit entry");
    edit.appendChild(icon("pencil"));
    edit.addEventListener("click", function () { startEdit(item.id); });

    var del = document.createElement("button");
    del.className = "icon del";
    del.dataset.tip = "Delete this entry — you can Undo";
    del.setAttribute("aria-label", "Delete entry");
    del.appendChild(icon("x"));
    del.addEventListener("click", function () { removeItem(item.id); });
    return [edit, del];
  }

  // A compact entry for the Week and Job views: same edit, delete and drag
  // as the Day view's ledger rows.
  function buildMiniEntry(item, day, showPill, ids) {
    if (item.id === editingId) return buildEditor(item, day);
    var li = document.createElement("li");
    li.className = "mini";
    li.dataset.id = item.id;
    tintJob(li, item.job);
    var many = ids.length > 1;
    // the job-coloured dot is the reorder handle: drag, or focus + up / down
    var grip = document.createElement("button");
    grip.type = "button";
    grip.className = "mgrip";
    grip.dataset.tip = many ? "Drag up or down to reorder — or onto another day or a job. Keyboard: ↑ ↓"
                            : "Drag onto another day to move it, or onto a job to link it";
    grip.setAttribute("aria-label", many
      ? "Entry " + (ids.indexOf(item.id) + 1) + " of " + ids.length + ". Press up or down to reorder"
      : "Entry");
    if (many) reorderKeys(grip, day, item, ids, ".mgrip");
    li.appendChild(grip);
    if (many) li.appendChild(buildMover(day, item, ids));
    makeReorderTarget(li, day, item);
    var t = document.createElement("span");
    t.className = "mt";
    fillTagged(t, item.text);
    if (item.photos) { t.appendChild(document.createTextNode(" ")); t.appendChild(photoBadge(item)); }
    t.addEventListener("dblclick", function () { startEdit(item.id); });
    li.appendChild(t);
    var pill = showPill && jobPill(item);
    if (pill) li.appendChild(pill);
    entryButtons(item).forEach(function (b) { li.appendChild(b); });
    makeEntryDraggable(li, item);
    return li;
  }

  function buildEntry(item, idx, day) {
    var li = document.createElement("li");
    li.className = "entry";
    li.dataset.id = item.id;
    tintJob(li, item.job);
    makeEntryDraggable(li, item);
    makeReorderTarget(li, day, item);
    var ids = (data[day] || []).map(function (it) { return it.id; });
    var count = ids.length;

    // the number doubles as the reorder handle: drag it, or focus it and
    // press up / down
    var num = document.createElement("button");
    num.type = "button";
    num.className = "num";
    num.textContent = idx + 1;
    num.dataset.tip = "Drag up or down to reorder — or onto another day or a job. Keyboard: ↑ ↓";
    num.setAttribute("aria-label", "Entry " + (idx + 1) + " of " + count + ". Press up or down to reorder");
    reorderKeys(num, day, item, ids, ".num");
    var mover = buildMover(day, item, ids);

    var txt = document.createElement("div");
    txt.className = "txt";
    fillTagged(txt, item.text);
    txt.addEventListener("dblclick", function () { startEdit(item.id); });
    var btns = entryButtons(item);

    var body = document.createElement("div");
    body.className = "body";
    body.appendChild(txt);
    var pill = jobPill(item);
    if (pill) body.appendChild(pill);
    if (item.photos) body.appendChild(photoStrip(item));

    li.appendChild(num);
    li.appendChild(mover);
    li.appendChild(body);
    if (photosOK) li.appendChild(photoButton(item));
    li.appendChild(btns[0]);
    li.appendChild(btns[1]);
    return li;
  }

  function buildEditor(item, day) {
    var li = document.createElement("li");
    li.className = "editing";

    var input = document.createElement("input");
    input.type = "text";
    input.maxLength = TEXT_MAX;
    input.value = item.text;
    input.setAttribute("aria-label", "Entry text");

    var jobWrap = document.createElement("div");
    jobWrap.className = "jobwrap";
    jobWrap.appendChild(icon("job"));
    var jobInput = document.createElement("input");
    jobInput.type = "text";
    jobInput.maxLength = JOB_MAX;
    jobInput.placeholder = "No job";
    jobInput.autocomplete = "off";
    jobInput.value = jobName(item);
    jobInput.setAttribute("aria-label", "Job for this entry");
    jobWrap.dataset.tip = "The job this entry belongs to — pick one, type a new name, or leave empty";
    jobWrap.appendChild(jobInput);
    jobPicker.attach(jobInput, jobWrap);

    var dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.className = "edate";
    dateInput.value = day;
    dateInput.required = true;
    dateInput.setAttribute("aria-label", "Date of this entry");
    dateInput.dataset.tip = "Change the date to move this entry to another day";

    function commit() {
      var v = input.value.trim();
      editingId = null;
      if (v === "") { removeItem(item.id); return; }
      var changed = false;
      if (v !== item.text) { item.text = v; changed = true; }
      var jid = useJob(jobInput.value);
      if ((item.job || null) !== jid) {
        if (jid) item.job = jid; else delete item.job;
        changed = true;
      }
      if (changed) save();
      // a valid new date moves it (moveEntry renders and offers Undo)
      var to = parseDateFlexible(dateInput.value);
      if (to && to !== day && moveEntry(item.id, to)) return;
      render();
    }
    function cancel() {
      editingId = null;
      render();
    }
    [input, jobInput, dateInput].forEach(function (el) {
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        if (e.key === "Escape") { e.preventDefault(); cancel(); }
      });
    });

    var row = document.createElement("div");
    row.className = "editrow";
    row.appendChild(jobWrap);
    row.appendChild(dateInput);
    var saveBtn = document.createElement("button");
    saveBtn.className = "save";
    saveBtn.textContent = "Save";
    saveBtn.addEventListener("click", commit);
    var cancelBtn = document.createElement("button");
    cancelBtn.className = "cancel";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", cancel);
    row.appendChild(saveBtn);
    row.appendChild(cancelBtn);

    li.appendChild(input);
    li.appendChild(row);
    setTimeout(function () { input.focus(); input.select(); }, 0);
    return li;
  }

  function startEdit(id) {
    editingId = id;
    render();
  }

  // Months collapse so years of history stay scannable. Only the month
  // being viewed opens by default; toggles live for the session.
  var monthOpen = {};
  var lastViewedMonth = null;
  function monthIsOpen(m) {
    return monthOpen[m] === undefined ? m === currentDate.slice(0, 7) : monthOpen[m];
  }

  function renderSidebar() {
    var m = currentDate.slice(0, 7);
    if (m !== lastViewedMonth) {
      monthOpen[m] = true; // moving into a month always reveals it
      lastViewedMonth = m;
    }

    var ul = $("dayList");
    ul.innerHTML = "";
    var days = Object.keys(data).filter(function (d) {
      return data[d] && data[d].length > 0;
    });
    if (days.indexOf(currentDate) === -1) days.push(currentDate);
    days.sort().reverse();

    var order = [], groups = {};
    days.forEach(function (d) {
      var key = d.slice(0, 7);
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(d);
    });

    order.forEach(function (key) {
      var open = monthIsOpen(key);
      var entryTotal = groups[key].reduce(function (sum, d) {
        return sum + (data[d] || []).length;
      }, 0);

      var headLi = document.createElement("li");
      var head = document.createElement("div");
      head.className = "mgroup";

      var toggle = document.createElement("button");
      toggle.className = "mtoggle";
      var chev = document.createElement("span");
      chev.className = "chev" + (open ? " open" : "");
      chev.textContent = "▸";
      toggle.appendChild(chev);
      toggle.appendChild(document.createTextNode(monthLabel(key + "-01")));
      var badge = document.createElement("span");
      badge.className = "mbadge";
      badge.textContent = groups[key].filter(function (d) { return (data[d] || []).length > 0; }).length || "";
      toggle.appendChild(badge);
      toggle.dataset.tip = entryTotal + " entr" + (entryTotal === 1 ? "y" : "ies") + " — click to " + (open ? "fold" : "unfold") + " the month";
      toggle.addEventListener("click", function () {
        monthOpen[key] = !monthIsOpen(key);
        renderSidebar();
        markScrollable();
      });
      // dragging a task over a folded month unfolds it
      toggle.addEventListener("dragenter", function () {
        if (!monthIsOpen(key)) { monthOpen[key] = true; renderSidebar(); }
      });

      var goto = document.createElement("button");
      goto.className = "mgoto";
      goto.appendChild(icon("grid"));
      goto.dataset.tip = "Open " + monthLabel(key + "-01") + " in the Month view";
      goto.setAttribute("aria-label", "Open " + monthLabel(key + "-01") + " in the Month view");
      goto.addEventListener("click", function () {
        currentDate = groups[key][0];
        setView("month");
      });

      head.appendChild(toggle);
      head.appendChild(goto);
      headLi.appendChild(head);
      ul.appendChild(headLi);

      if (!open) return;

      groups[key].forEach(function (d) {
        var li = document.createElement("li");
        var btn = document.createElement("button");
        btn.className = "dayrow" + (d === currentDate ? " current" : "");
        var label = document.createElement("span");
        var dd = dateObj(d);
        label.textContent = DOW[dd.getDay()] + " " + dd.getDate();
        btn.appendChild(label);
        var n = (data[d] || []).length;
        btn.dataset.tip = "Open " + prettyDate(d) + (n ? " — " + n + " entr" + (n === 1 ? "y" : "ies") : "");
        if (d === todayISO()) {
          var tag = document.createElement("span");
          tag.className = "tag";
          tag.textContent = "today";
          btn.appendChild(tag);
        }
        if (n > 0) {
          var count = document.createElement("span");
          count.className = "count";
          count.textContent = n;
          btn.appendChild(count);
        }
        btn.addEventListener("click", function () {
          currentDate = d;
          editingId = null;
          render();
        });
        btn.dataset.day = d;
        makeDropTarget(btn, function () { return d; });
        li.appendChild(btn);
        ul.appendChild(li);
      });
    });
  }

  // ---------- jobs sidebar ----------
  var renamingJob = null;
  var showArchived = false; // the archived jobs are folded away until asked for

  // Most recently worked jobs first; jobs with nothing logged sit at the end.
  // Archived jobs are left out of the list and the job boxes' suggestions.
  function renderJobs() {
    var stats = jobStats();
    var active = activeJobs();
    var archivedN = jobs.length - active.length;
    if (archivedN === 0) showArchived = false;
    $("jobCount").textContent = active.length ? String(active.length) : "";

    var sorted = jobs.slice().sort(function (a, b) {
      if (!a.archived !== !b.archived) return a.archived ? 1 : -1;
      var la = stats[a.id] ? stats[a.id].last : "", lb = stats[b.id] ? stats[b.id].last : "";
      if (la !== lb) return la < lb ? 1 : -1;
      return a.text.localeCompare(b.text);
    });
    jobChoices = sorted.filter(function (j) { return !j.archived; });
    if (jobPicker.input) jobPicker.render();

    var ul = $("jobList");
    ul.innerHTML = "";
    if (active.length === 0) {
      var li0 = document.createElement("li");
      var span = document.createElement("span");
      span.className = "nothing";
      span.textContent = archivedN ? "Every job is archived" : "No jobs yet — type one in the Job box";
      li0.appendChild(span);
      ul.appendChild(li0);
    }

    // each job's bar shows its share of the busiest job's entries
    var busiest = jobs.reduce(function (m, j) { return Math.max(m, stats[j.id] ? stats[j.id].n : 0); }, 0);
    sorted.forEach(function (j) {
      if (j.archived && !showArchived) return;
      var st = stats[j.id];
      var li = document.createElement("li");
      li.style.setProperty("--share", (st && busiest ? Math.max(6, Math.round(100 * st.n / busiest)) : 0) + "%");
      li.className = "row" + (j.archived ? " archived" : "") + (view === "job" && currentJob === j.id ? " current" : "");

      if (renamingJob === j.id) {
        var input = document.createElement("input");
        input.type = "text";
        input.className = "jobedit";
        input.value = j.text;
        input.maxLength = JOB_MAX;
        input.setAttribute("aria-label", "Rename job " + j.text);
        var done = false;
        var finish = function (keep) {
          if (done) return;
          done = true;
          renamingJob = null;
          if (keep) renameJob(j.id, input.value);
          render();
        };
        input.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); finish(true); }
          if (e.key === "Escape") { e.preventDefault(); finish(false); }
        });
        input.addEventListener("blur", function () { finish(true); });
        li.appendChild(input);
        ul.appendChild(li);
        setTimeout(function () { input.focus(); input.select(); }, 0);
        return;
      }

      var dot = document.createElement("button");
      dot.className = "jobdot";
      tintJob(dot, j.id);
      li.style.setProperty("--job", jobColor(j));
      dot.dataset.tip = "Change this job's colour";
      dot.setAttribute("aria-label", "Change colour of job " + j.text);
      dot.addEventListener("click", function () {
        j.color = ((validColor(j.color) ? j.color : 0) + 1) % JOB_COLORS.length;
        saveJobs();
        render();
      });
      li.appendChild(dot);

      var row = document.createElement("button");
      row.className = "jobrow";
      row.appendChild(icon("job"));
      var name = document.createElement("span");
      name.className = "jn";
      name.textContent = j.text;
      row.appendChild(name);
      if (st) {
        var count = document.createElement("span");
        count.className = "count";
        count.textContent = st.n;
        row.appendChild(count);
      }
      var open = wishlist.filter(function (it) { return it.job === j.id; }).length +
        recurring.filter(function (it) { return it.job === j.id; }).length;
      row.dataset.tip = (j.archived ? "Archived · " : "") + (st
        ? st.n + " entr" + (st.n === 1 ? "y" : "ies") + " over " + st.days.length + " day" + (st.days.length === 1 ? "" : "s")
        : "Nothing logged yet") +
        (open ? " · " + open + " on the wishlist/recurring" : "") + " — click to see it all";
      row.addEventListener("click", function () { openJob(j.id); });

      var ren = document.createElement("button");
      ren.className = "wbtn ren";
      ren.appendChild(icon("pencil"));
      ren.dataset.tip = "Rename this job";
      ren.setAttribute("aria-label", "Rename job " + j.text);
      ren.addEventListener("click", function () {
        renamingJob = j.id;
        renderJobs();
      });

      var kill = document.createElement("button");
      kill.className = "wbtn kill";
      kill.appendChild(icon("x"));
      kill.dataset.tip = "Delete this job — its entries stay in the log. You can Undo";
      kill.setAttribute("aria-label", "Delete job " + j.text);
      kill.addEventListener("click", function () { removeJob(j.id); });

      var arch = document.createElement("button");
      arch.className = "wbtn arch";
      arch.appendChild(icon(j.archived ? "restore" : "archive"));
      arch.dataset.tip = j.archived
        ? "Restore this job to the Jobs list"
        : "Archive this job — finished work leaves the list, everything on it stays. You can Undo";
      arch.setAttribute("aria-label", (j.archived ? "Restore job " : "Archive job ") + j.text);
      arch.addEventListener("click", function () { setArchived(j.id, !j.archived); });

      li.appendChild(row);
      li.appendChild(ren);
      li.appendChild(arch);
      li.appendChild(kill);
      li.dataset.job = j.id;
      makeJobDropTarget(li, function () { return j.id; });
      ul.appendChild(li);
    });

    if (archivedN) {
      var tli = document.createElement("li");
      tli.className = "archtoggle";
      var tb = document.createElement("button");
      tb.type = "button";
      tb.id = "archToggle";
      tb.setAttribute("aria-expanded", showArchived ? "true" : "false");
      tb.appendChild(icon("archive"));
      tb.appendChild(document.createTextNode(showArchived ? "Hide archived" : "Show " + archivedN + " archived"));
      tb.dataset.tip = showArchived ? "Fold the archived jobs away again" : "Finished jobs you archived — open one, or restore it";
      tb.addEventListener("click", function () {
        showArchived = !showArchived;
        renderJobs();
        $("archToggle").focus();
      });
      tli.appendChild(tb);
      ul.appendChild(tli);
    }
  }

  // Archiving hides a finished job from the Jobs list and the job boxes.
  // Nothing on it changes: its entries, colour and Job view all stay.
  function setArchived(id, on) {
    var j = jobById(id);
    if (!j || !!j.archived === on) return;
    if (on) {
      j.archived = true;
      retargetJobBoxes(j.text, ""); // stop offering a finished job for new work
    } else {
      delete j.archived;
    }
    saveJobs();
    render();
    toast(on ? "“" + j.text + "” archived — find it under Show archived" : "“" + j.text + "” is back in your Jobs", function () {
      if (on) delete j.archived; else j.archived = true;
      saveJobs();
      render();
    });
  }

  function addJobFromSide() {
    var input = $("newJobSide");
    var name = cleanJobName(input.value);
    if (name === "") return;
    var known = jobByName(name);
    if (known && known.archived) {
      setArchived(known.id, false);
    } else if (known) {
      toast("“" + known.text + "” is already a job");
    } else {
      ensureJob(name);
      toast("Job added — pick it in the Job box to log against it");
    }
    input.value = "";
    renderJobs();
    input.focus();
  }

  function renameJob(id, name) {
    var j = jobById(id);
    var clean = cleanJobName(name);
    if (!j || clean === "" || clean === j.text) return;
    var other = jobByName(clean);
    if (other && other.id !== id) { toast("There's already a job called “" + other.text + "”"); return; }
    var old = j.text;
    j.text = clean;
    saveJobs();
    retargetJobBoxes(old, clean);
  }

  function removeJob(id) {
    var i = jobs.findIndex(function (j) { return j.id === id; });
    if (i === -1) return;
    var gone = jobs.splice(i, 1)[0];
    // entries, wishlist and recurring items all keep their place, minus the job
    var touched = [];
    function strip(it) { if (it.job === id) { touched.push(it); delete it.job; } }
    Object.keys(data).forEach(function (d) { (data[d] || []).forEach(strip); });
    wishlist.forEach(strip);
    recurring.forEach(strip);
    // job boxes shouldn't keep offering a job that no longer exists
    retargetJobBoxes(gone.text, "");
    function saveAll() { saveJobs(); save(); saveWishlist(); saveRecurring(); }
    saveAll();
    render();
    toast("Job deleted" + (touched.length ? " — the " + touched.length + " item" + (touched.length === 1 ? "" : "s") + " on it stay, without the job" : ""), function () {
      jobs.splice(Math.min(i, jobs.length), 0, gone);
      touched.forEach(function (it) { it.job = gone.id; });
      saveAll();
      render();
    });
  }

  // Every "Job (optional)" box behaves the same: it stays set between adds,
  // matches an existing job whatever the case, and ✕ clears it. The boxes
  // are registered so a rename or delete reaches all of them.
  var jobBoxes = {};
  function registerJobBox(key, input, wrap, clearBtn, tips, next) {
    var box = { input: input, wrap: wrap, tips: tips };
    jobBoxes[key] = box;
    jobPicker.attach(input, wrap, { next: next });
    input.addEventListener("input", function () { syncJobInput(box); });
    input.addEventListener("change", function () { syncJobInput(box); });
    input.addEventListener("blur", function () {
      var known = jobByName(input.value);
      setJobInput(box, known ? known.text : cleanJobName(input.value)); // the job's exact spelling
    });
    clearBtn.addEventListener("click", function () {
      setJobInput(box, "");
      input.focus();
    });
    syncJobInput(box);
    return box;
  }
  function syncJobInput(box) {
    var v = cleanJobName(box.input.value);
    box.wrap.classList.toggle("set", v !== "");
    var known = jobByName(v);
    box.wrap.dataset.tip = v === "" ? box.tips.empty
      : (known ? box.tips.set + " “" + known.text + "”" : "New job “" + v + "” — created when you add") + " · ✕ to stop";
  }
  function setJobInput(box, name) {
    box.input.value = name;
    syncJobInput(box);
  }
  function setJobBox(name) { setJobInput(jobBoxes.main, name); }
  // After a rename (newName) or delete (""), boxes showing the old name follow.
  function retargetJobBoxes(oldName, newName) {
    Object.keys(jobBoxes).forEach(function (k) {
      var box = jobBoxes[k];
      if (cleanJobName(box.input.value).toLowerCase() === oldName.toLowerCase()) setJobInput(box, newName);
    });
  }

  // Import merging. A file that carries jobs (ctx.jobAware) treats the same
  // words on different jobs as different items; a file from before jobs
  // can't tell, so the same words count as a duplicate whatever the job.
  // A job in the file fills in a job-less item that was already here — so
  // re-importing a newer backup upgrades older copies — but never one this
  // same import just added, which keeps a backup's own rows apart.
  // Returns "added", "updated" or "dup".
  function newImport(jobAware) { return { jobAware: jobAware, fresh: {} }; }
  function mergeItem(list, text, jobId, ctx) {
    var same = list.filter(function (it) { return it.text === text; });
    var jobOf = function (it) { return jobById(it.job) ? it.job : null; };
    if (!ctx.jobAware) {
      if (same.length) { ctx.last = same[0]; return "dup"; }
    } else {
      var match = same.find(function (it) { return jobOf(it) === (jobId || null); });
      if (match) { ctx.last = match; return "dup"; }
      var bare = jobId && same.find(function (it) { return !jobOf(it) && !ctx.fresh[it.id]; });
      if (bare) { bare.job = jobId; ctx.last = bare; return "updated"; }
    }
    var item = { id: newId(), text: text };
    if (jobId) item.job = jobId;
    list.push(item);
    ctx.fresh[item.id] = true;
    ctx.last = item; // the item the incoming one became, so its photos can follow
    return "added";
  }

  // ---------- entries anywhere ----------
  // Entry ids are unique across the whole log, so an id alone finds one —
  // which lets the Day, Week and Job views share edit, delete and move.
  function findEntry(id) {
    var days = Object.keys(data);
    for (var i = 0; i < days.length; i++) {
      var list = data[days[i]] || [];
      for (var k = 0; k < list.length; k++) {
        if (list[k].id === id) return { day: days[i], index: k, item: list[k] };
      }
    }
    return null;
  }

  function moveEntry(id, toDay) {
    var f = findEntry(id);
    if (!f || !toDay || f.day === toDay) return false;
    data[f.day].splice(f.index, 1);
    if (!data[toDay]) data[toDay] = [];
    data[toDay].push(f.item);
    if (editingId === id) editingId = null;
    save();
    render();
    toast("Moved to " + niceDay(toDay), function () {
      removeEntryById(toDay, id);
      if (!data[f.day]) data[f.day] = [];
      data[f.day].splice(Math.min(f.index, data[f.day].length), 0, f.item);
      save();
      render();
    });
    return true;
  }

  // Dropping anything — an entry, a wishlist or a recurring item — on a job
  // links it to that job.
  function makeJobDropTarget(el, getJob) {
    el.addEventListener("dragover", function (e) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "link";
      el.classList.add("droptarget");
    });
    el.addEventListener("dragleave", function (e) {
      if (!el.contains(e.relatedTarget)) el.classList.remove("droptarget");
    });
    el.addEventListener("drop", function (e) {
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove("droptarget");
      linkToJob(e.dataTransfer.getData("text/plain"), getJob());
    });
  }

  function linkToJob(payload, jobId) {
    var job = jobById(jobId);
    var kind = payload.charAt(0), id = payload.slice(2), item = null;
    if (!job || payload.charAt(1) !== ":") return;
    if (kind === "e") {
      var f = findEntry(id);
      item = f && f.item;
    } else if (kind === "w" || kind === "r") {
      item = queueList(kind).find(function (it) { return it.id === id; });
    }
    if (!item) return;
    if (item.job === jobId) { toast("Already on “" + job.text + "”"); return; }
    var before = item.job;
    var persist = function () { if (kind === "e") save(); else saveQueue(kind); };
    item.job = jobId;
    persist();
    render();
    toast("Linked to “" + job.text + "”", function () {
      if (before) item.job = before; else delete item.job;
      persist();
      render();
    });
  }

  // ---------- wishlist & recurring ----------
  // Drag payloads are prefixed: "w:<id>" wishlist (moves), "r:<id>" recurring
  // (copies), "e:<id>" an entry (moves to the day dropped on).
  function makeDropTarget(el, getDay) {
    el.addEventListener("dragover", function (e) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      el.classList.add("droptarget");
    });
    el.addEventListener("dragleave", function () {
      el.classList.remove("droptarget");
    });
    el.addEventListener("drop", function (e) {
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove("droptarget");
      var payload = e.dataTransfer.getData("text/plain");
      if (payload.indexOf("w:") === 0 || payload.indexOf("r:") === 0) {
        sendQueueItem(payload.charAt(0), payload.slice(2), getDay());
      } else if (payload.indexOf("e:") === 0) {
        moveEntry(payload.slice(2), getDay());
      }
    });
  }

  // The two sidebar lists share everything but what logging does:
  // "w" (wishlist) moves the item onto the day, "r" (recurring) copies it.
  var QUEUE = {
    w: { input: "newWish", noun: "wishlist item", removed: "Removed from wishlist" },
    r: { input: "newRec", noun: "recurring task", removed: "Recurring task deleted" }
  };
  function queueList(kind) { return kind === "w" ? wishlist : recurring; }
  function saveQueue(kind) { if (kind === "w") saveWishlist(); else saveRecurring(); }
  function removeEntryById(day, entryId) {
    var list = data[day] || [];
    var k = list.findIndex(function (it) { return it.id === entryId; });
    if (k !== -1) list.splice(k, 1);
  }

  function assignRecurringToDay(id, day) {
    var item = recurring.find(function (it) { return it.id === id; });
    if (!item) return;
    if (!data[day]) data[day] = [];
    var job = jobById(item.job) ? item.job : null;
    if (loggedOn(day, item)) { toast("Already logged on " + niceDay(day)); return; }
    var entry = { id: newId(), text: item.text };
    if (job) entry.job = job;
    data[day].push(entry);
    save();
    render();
    toast("Logged on " + niceDay(day) + " — kept in Recurring", function () {
      removeEntryById(day, entry.id);
      save();
      render();
    });
  }

  // Has this recurring task (same words, same job) been logged on that day?
  function loggedOn(day, item) {
    var job = jobById(item.job) ? item.job : null;
    return (data[day] || []).some(function (it) {
      return it.text === item.text && (jobById(it.job) ? it.job : null) === job;
    });
  }

  // ---------- due today ----------
  // A recurring task with a schedule is offered on the days it's due, at
  // the top of today's log, until it's logged or skipped for the day.
  // Skips only last the day, so they're a preference, not data.
  var SKIP_KEY = "track.skipped.v1";
  function skippedToday() {
    try {
      var sk = JSON.parse(readStore(SKIP_KEY) || "null");
      return sk && sk.day === todayISO() && Array.isArray(sk.ids) ? sk.ids : [];
    } catch (e) { return []; }
  }
  function dueToday() {
    var today = todayISO(), dow = dateObj(today).getDay(), skipped = skippedToday();
    return recurring.filter(function (it) {
      return it.days && it.days.indexOf(dow) !== -1 && skipped.indexOf(it.id) === -1 && !loggedOn(today, it);
    });
  }
  function skipToday(id) {
    var item = recurring.find(function (it) { return it.id === id; });
    if (!item) return;
    var before = skippedToday();
    setPref(SKIP_KEY, JSON.stringify({ day: todayISO(), ids: before.concat(id) }));
    render();
    toast("“" + item.text + "” skipped for today", function () {
      setPref(SKIP_KEY, JSON.stringify({ day: todayISO(), ids: before }));
      render();
    });
  }
  // Keep the keyboard on the strip after an item leaves it.
  function refocusDue() {
    var next = $("dueBar").querySelector(".dlog");
    (next || $("newItem")).focus({ preventScroll: true });
  }
  function renderDue() {
    var bar = $("dueBar");
    var due = view === "day" && currentDate === todayISO() ? dueToday() : [];
    bar.innerHTML = "";
    bar.hidden = due.length === 0;
    if (!due.length) return;
    var head = document.createElement("p");
    head.className = "duehead";
    head.appendChild(icon("repeat"));
    head.appendChild(document.createTextNode("Due today"));
    bar.appendChild(head);
    var ul = document.createElement("ul");
    due.forEach(function (it) {
      var li = document.createElement("li");
      li.dataset.id = it.id;
      tintJob(li, it.job);
      var t = document.createElement("span");
      t.className = "dt";
      t.textContent = it.text;
      li.appendChild(t);
      var pill = jobPill(it);
      if (pill) li.appendChild(pill);
      var log = document.createElement("button");
      log.type = "button";
      log.className = "dlog";
      log.appendChild(icon("check"));
      log.appendChild(document.createTextNode("Log"));
      log.dataset.tip = "Log it today — it stays in Recurring for next time";
      log.setAttribute("aria-label", "Log “" + it.text + "” today");
      log.addEventListener("click", function () { assignRecurringToDay(it.id, todayISO()); refocusDue(); });
      var skip = document.createElement("button");
      skip.type = "button";
      skip.className = "dskip";
      skip.appendChild(icon("x"));
      skip.dataset.tip = "Not today — it's offered again next time it's due";
      skip.setAttribute("aria-label", "Skip “" + it.text + "” today");
      skip.addEventListener("click", function () { skipToday(it.id); refocusDue(); });
      li.appendChild(log);
      li.appendChild(skip);
      ul.appendChild(li);
    });
    bar.appendChild(ul);
  }

  // ---------- reminders ----------
  // A nudge at a time you choose when recurring tasks are due that day.
  // Docket has no server, so the nudge comes from the page itself: it works
  // while Docket is open — in any tab, minimised, or as the installed app —
  // but not once it's closed. If you're looking at Docket when it's due, a
  // message appears in the app; otherwise it's a system notification (if
  // the browser allows them), which opens Docket on today when clicked.
  // Once a day at most; the setting and the day last reminded are
  // preferences, not data.
  var REMIND_KEY = "track.reminders.v1";
  var REMINDED_KEY = "track.reminded.v1";
  function remindPrefs() {
    try {
      var r = JSON.parse(readStore(REMIND_KEY) || "null");
      if (r && typeof r === "object" && /^\d{2}:\d{2}$/.test(r.time)) return { on: r.on === true, time: r.time };
    } catch (e) { /* unreadable: start again */ }
    return { on: false, time: "08:00" };
  }
  function canNotify() { return typeof window.Notification === "function"; }
  function nowHHMM() {
    var d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function renderRemind() {
    var r = remindPrefs();
    $("remindOn").setAttribute("aria-checked", r.on ? "true" : "false");
    $("remindTime").value = r.time;
    $("remindTime").disabled = !r.on;
    var stat = $("remindStat");
    var msg = "";
    if (r.on) {
      var scheduled = recurring.some(function (it) { return it.days; });
      if (!scheduled) msg = "No recurring task has days set yet — ✎ a task to choose its days.";
      else if (!canNotify()) msg = "This browser can't show notifications, so the nudge appears inside Docket.";
      else if (Notification.permission === "denied") msg = "Notifications are blocked for Docket in this browser, so the nudge appears inside Docket.";
      else msg = "Works while Docket is open, even in the background. Closed, it can't remind you.";
    }
    stat.textContent = msg;
    stat.hidden = msg === "";
  }
  function setRemind(on, time) {
    setPref(REMIND_KEY, JSON.stringify({ on: on, time: time }));
    // turning it on (or moving the time) after today's nudge has passed
    // doesn't fire straight away for today
    if (on && time <= nowHHMM()) setPref(REMINDED_KEY, todayISO());
    else setPref(REMINDED_KEY, null);
    renderRemind();
  }
  async function turnRemindOn() {
    var time = $("remindTime").value || "08:00";
    setRemind(true, time);
    if (canNotify() && Notification.permission === "default") {
      try { await Notification.requestPermission(); } catch (e) { /* older browsers: callback style, or none */ }
    }
    renderRemind();
    toast("Reminder on — " + time + " on days a recurring task is due");
  }
  function checkReminder() {
    var r = remindPrefs();
    if (!r.on || storageBlocked) return;
    var today = todayISO();
    if (readStore(REMINDED_KEY) === today || nowHHMM() < r.time) return;
    setPref(REMINDED_KEY, today); // first, so a second tab doesn't nudge too
    var due = dueToday();
    if (!due.length) return;
    var title = due.length === 1 ? "1 recurring task due today" : due.length + " recurring tasks due today";
    var body = due.slice(0, 4).map(function (it) { return it.text; }).join(" · ") + (due.length > 4 ? " · …" : "");
    var looking = document.visibilityState === "visible" && document.hasFocus();
    if (looking || !canNotify() || Notification.permission !== "granted") {
      if (view !== "day" || currentDate !== today) { currentDate = today; editingId = null; setView("day"); }
      toast("⏰ " + title + " — they're at the top of today's log", null, 9000);
      return;
    }
    notify(title, body);
  }
  // The installed app shows it through its service worker (the only way
  // some platforms allow); a tab uses a plain notification.
  function notify(title, body) {
    var opts = { body: body, tag: "docket-due", icon: "icons/icon-192.png", badge: "icons/icon-192.png" };
    function plain() {
      try {
        var n = new Notification(title, opts);
        n.onclick = function () { window.focus(); goToday(); n.close(); };
      } catch (e) { toast("⏰ " + title, null, 9000); }
    }
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then(function (reg) { return reg.showNotification(title, opts); }).catch(plain);
    } else {
      plain();
    }
  }
  $("remindOn").addEventListener("click", function () {
    if (!remindPrefs().on) turnRemindOn();
    else { setRemind(false, $("remindTime").value || remindPrefs().time); toast("Reminder off"); }
  });
  $("remindTime").addEventListener("change", function () {
    if (/^\d{2}:\d{2}$/.test(this.value)) setRemind(true, this.value);
  });

  // ---------- quick phrases ----------
  // The entries you keep typing, offered back as one-tap chips under the
  // entry box. They're learnt from the log itself — nothing to set up and
  // nothing new saved: any wording logged on two or more days in the last
  // PHRASE_DAYS, on an active job or none, ranked by how often and how
  // lately. A phrase already logged on the open day, or waiting in Due
  // today, isn't offered. ✕ hides one for good (a preference, with Undo).
  var PHRASE_KEY = "track.phrases.hidden.v1";
  var PHRASE_DAYS = 120, PHRASE_MIN = 2, PHRASE_SHOW = 8, PHRASE_HIDE_MAX = 300;
  function phraseKey(text, jobId) {
    return text.trim().replace(/\s+/g, " ").toLowerCase() + "\u0001" + (jobId || "");
  }
  function hiddenPhrases() {
    try {
      var h = JSON.parse(readStore(PHRASE_KEY) || "[]");
      return Array.isArray(h) ? h.filter(function (k) { return typeof k === "string"; }) : [];
    } catch (e) { return []; }
  }
  var phraseCache = { key: "", list: [] };
  function quickPhrases() {
    var today = todayISO();
    var hidden = hiddenPhrases();
    var boxJob = jobByName($("newJob").value);
    var cacheKey = dataVersion + "|" + currentDate + "|" + today + "|" + hidden.length + "|" + (boxJob ? boxJob.id : "") + "|" + recurring.length + "|" + skippedToday().length;
    if (phraseCache.key === cacheKey) return phraseCache.list;
    var since = shiftDay(today, -PHRASE_DAYS);
    var seen = {};
    Object.keys(data).forEach(function (d) {
      if (d < since || d > today) return;
      (data[d] || []).forEach(function (it) {
        var j = it.job ? jobById(it.job) : null;
        if (it.job && (!j || j.archived)) return; // only work on jobs still going
        var k = phraseKey(it.text, j ? j.id : null);
        var p = seen[k] || (seen[k] = { key: k, text: it.text.trim(), job: j ? j.id : null, days: {}, score: 0, last: d });
        if (!p.days[d]) {
          p.days[d] = true;
          // recent use counts for more: today 1, a month ago ½, four months ago ⅕
          p.score += 1 / (1 + Math.max(0, daysApart(d, today)) / 30);
        }
        if (d >= p.last) { p.last = d; p.text = it.text.trim(); } // the latest wording wins
      });
    });
    var onDay = {};
    (data[currentDate] || []).forEach(function (it) { onDay[phraseKey(it.text, jobById(it.job) ? it.job : null)] = true; });
    if (currentDate === today) dueToday().forEach(function (it) { onDay[phraseKey(it.text, jobById(it.job) ? it.job : null)] = true; });
    var list = Object.keys(seen).map(function (k) { return seen[k]; }).filter(function (p) {
      return Object.keys(p.days).length >= PHRASE_MIN && !onDay[p.key] && hidden.indexOf(p.key) === -1;
    });
    list.sort(function (a, b) {
      var am = boxJob && a.job === boxJob.id ? 1 : 0, bm = boxJob && b.job === boxJob.id ? 1 : 0;
      return bm - am || b.score - a.score || a.text.localeCompare(b.text);
    });
    list = list.slice(0, PHRASE_SHOW);
    phraseCache = { key: cacheKey, list: list };
    return list;
  }
  function daysApart(a, b) {
    return Math.round((dateObj(b) - dateObj(a)) / 86400000);
  }
  function renderPhrases() {
    var bar = $("phraseBar");
    var list = view === "day" ? quickPhrases() : [];
    bar.innerHTML = "";
    bar.hidden = list.length === 0;
    if (!list.length) return;
    var head = document.createElement("span");
    head.className = "phead";
    head.textContent = "Quick add";
    head.id = "phraseHead";
    bar.appendChild(head);
    var ul = document.createElement("ul");
    ul.setAttribute("aria-labelledby", "phraseHead");
    list.forEach(function (p) {
      var li = document.createElement("li");
      li.className = "phrase";
      tintJob(li, p.job);
      var add = document.createElement("button");
      add.type = "button";
      add.className = "padd";
      var jn = p.job ? jobById(p.job).text : "";
      add.dataset.tip = "Add “" + p.text + "”" + (jn ? " on " + jn : "") + " to " + niceDay(currentDate) +
        " — logged on " + plural(Object.keys(p.days).length, "day", "days") + " lately";
      add.setAttribute("aria-label", "Add “" + p.text + "”" + (jn ? " on " + jn : "") + " to " + niceDay(currentDate));
      if (p.job) {
        var dot = document.createElement("span");
        dot.className = "pdot";
        add.appendChild(dot);
      }
      var t = document.createElement("span");
      t.className = "pt";
      t.textContent = p.text;
      add.appendChild(t);
      add.addEventListener("click", function () { addPhrase(p); });
      var hide = document.createElement("button");
      hide.type = "button";
      hide.className = "phide";
      hide.appendChild(icon("x"));
      hide.dataset.tip = "Stop suggesting this";
      hide.setAttribute("aria-label", "Stop suggesting “" + p.text + "”");
      hide.addEventListener("click", function () { hidePhrase(p); });
      li.appendChild(add);
      li.appendChild(hide);
      ul.appendChild(li);
    });
    bar.appendChild(ul);
  }
  function addPhrase(p) {
    var day = currentDate;
    var entry = { id: newId(), text: p.text };
    if (p.job && jobById(p.job)) entry.job = p.job;
    if (!data[day]) data[day] = [];
    data[day].push(entry);
    save();
    render();
    var last = $("itemList").lastElementChild;
    if (last) last.classList.add("new");
    var next = $("phraseBar").querySelector(".padd");
    (next || $("newItem")).focus({ preventScroll: true });
    toast("Added “" + p.text + "”", function () {
      if (data[day]) data[day] = data[day].filter(function (it) { return it.id !== entry.id; });
      save();
      render();
    });
  }
  function hidePhrase(p) {
    var before = hiddenPhrases();
    setPref(PHRASE_KEY, JSON.stringify(before.concat(p.key).slice(-PHRASE_HIDE_MAX)));
    render();
    var next = $("phraseBar").querySelector(".padd");
    (next || $("newItem")).focus({ preventScroll: true });
    toast("“" + p.text + "” won't be suggested again", function () {
      setPref(PHRASE_KEY, JSON.stringify(before));
      render();
    });
  }

  function moveWishToDay(id, day) {
    var i = wishlist.findIndex(function (it) { return it.id === id; });
    if (i === -1) return;
    var item = wishlist.splice(i, 1)[0];
    if (!data[day]) data[day] = [];
    var entry = { id: newId(), text: item.text };
    if (jobById(item.job)) entry.job = item.job;
    data[day].push(entry);
    saveWishlist();
    save();
    render();
    toast("Moved to " + niceDay(day), function () {
      removeEntryById(day, entry.id);
      wishlist.splice(Math.min(i, wishlist.length), 0, item);
      saveWishlist();
      save();
      render();
    });
  }

  function sendQueueItem(kind, id, day) {
    if (kind === "w") moveWishToDay(id, day); else assignRecurringToDay(id, day);
  }

  function addQueueItem(kind) {
    var input = $(QUEUE[kind].input);
    var v = input.value.trim();
    if (v === "") return;
    var item = { id: newId(), text: v };
    var box = jobBoxes[kind];
    var jid = useJob(box.input.value);
    if (jid) {
      item.job = jid;
      setJobInput(box, jobById(jid).text);
    }
    queueList(kind).push(item);
    input.value = "";
    saveQueue(kind);
    render(); // a new job shows up in the Jobs list and Job view too
    input.focus();
  }

  function removeQueueItem(kind, id) {
    var list = queueList(kind);
    var i = list.findIndex(function (it) { return it.id === id; });
    if (i === -1) return;
    var gone = list.splice(i, 1)[0];
    if (queueEdit && queueEdit.id === id) queueEdit = null;
    saveQueue(kind);
    render();
    toast(QUEUE[kind].removed, function () {
      var l = queueList(kind);
      l.splice(Math.min(i, l.length), 0, gone);
      saveQueue(kind);
      render();
    });
  }

  // The list item being edited: { kind, id }; focus is taken once, on open,
  // so unrelated re-renders don't pull the cursor into the sidebar.
  var queueEdit = null;
  var queueEditFocus = false;
  function startQueueEdit(kind, id) {
    queueEdit = { kind: kind, id: id };
    queueEditFocus = true;
    render();
  }

  function buildQueueEditor(kind, item) {
    var li = document.createElement("li");
    li.className = "qediting";

    var input = document.createElement("input");
    input.type = "text";
    input.maxLength = TEXT_MAX;
    input.value = item.text;
    input.setAttribute("aria-label", "Edit " + QUEUE[kind].noun);

    var jobWrap = document.createElement("div");
    jobWrap.className = "jobwrap";
    jobWrap.dataset.tip = "The job this belongs to — pick one, type a new name, or leave empty";
    jobWrap.appendChild(icon("job"));
    var jobInput = document.createElement("input");
    jobInput.type = "text";
    jobInput.maxLength = JOB_MAX;
    jobInput.placeholder = "No job";
    jobInput.autocomplete = "off";
    jobInput.value = jobName(item);
    jobInput.setAttribute("aria-label", "Job for this " + QUEUE[kind].noun);
    jobWrap.appendChild(jobInput);
    jobPicker.attach(jobInput, jobWrap);

    // recurring tasks can repeat on chosen weekdays
    var picked = (item.days || []).slice();
    var daysRow = null;
    if (kind === "r") {
      daysRow = document.createElement("div");
      daysRow.className = "dayspick";
      daysRow.setAttribute("role", "group");
      daysRow.setAttribute("aria-label", "Due on");
      var dl = document.createElement("span");
      dl.className = "dl";
      dl.textContent = "Due on";
      daysRow.appendChild(dl);
      WEEK_ORDER.forEach(function (d) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = DOW[d].charAt(0);
        b.dataset.tip = LONGDOW[d];
        b.setAttribute("aria-label", LONGDOW[d]);
        var sync = function () {
          var on = picked.indexOf(d) !== -1;
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", on ? "true" : "false");
        };
        b.addEventListener("click", function () {
          var at = picked.indexOf(d);
          if (at === -1) picked.push(d); else picked.splice(at, 1);
          sync();
        });
        sync();
        daysRow.appendChild(b);
      });
    }

    function commit() {
      var v = input.value.trim();
      queueEdit = null;
      if (v === "") { removeQueueItem(kind, item.id); return; }
      item.text = v;
      var jid = useJob(jobInput.value);
      if (jid) item.job = jid; else delete item.job;
      if (kind === "r") {
        var days = cleanDays(picked);
        if (days) item.days = days; else delete item.days;
      }
      saveQueue(kind);
      render();
    }
    function cancel() {
      queueEdit = null;
      render();
    }
    [input, jobInput].forEach(function (el) {
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        if (e.key === "Escape") { e.preventDefault(); cancel(); }
      });
    });

    var row = document.createElement("div");
    row.className = "qrow";
    var saveBtn = document.createElement("button");
    saveBtn.className = "save";
    saveBtn.textContent = "Save";
    saveBtn.addEventListener("click", commit);
    var cancelBtn = document.createElement("button");
    cancelBtn.className = "cancel";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", cancel);
    row.appendChild(saveBtn);
    row.appendChild(cancelBtn);

    li.appendChild(input);
    li.appendChild(jobWrap);
    if (daysRow) li.appendChild(daysRow);
    li.appendChild(row);
    if (queueEditFocus) {
      queueEditFocus = false;
      setTimeout(function () { input.focus(); input.select(); }, 0);
    }
    return li;
  }

  // Shared renderer for the two sidebar queues (wishlist + recurring).
  function renderQueue(kind, ul, cfg) {
    var list = queueList(kind);
    ul.innerHTML = "";
    var dueIds = kind === "r" ? dueToday().map(function (it) { return it.id; }) : [];

    if (list.length === 0) {
      var li0 = document.createElement("li");
      li0.style.cursor = "default";
      var span = document.createElement("span");
      span.className = "nothing";
      span.textContent = cfg.emptyText;
      li0.appendChild(span);
      ul.appendChild(li0);
      return;
    }

    list.forEach(function (item) {
      if (queueEdit && queueEdit.kind === kind && queueEdit.id === item.id) {
        ul.appendChild(buildQueueEditor(kind, item));
        return;
      }
      var li = document.createElement("li");
      li.draggable = true;
      li.dataset.id = item.id;

      var grip = document.createElement("span");
      grip.className = "grip";
      grip.textContent = cfg.grip;

      var body = document.createElement("div");
      body.className = "wbody";
      var txt = document.createElement("div");
      txt.className = "wtxt";
      txt.textContent = item.text;
      txt.dataset.tip = "Click to edit · drag onto the log or any day";
      txt.addEventListener("click", function () { startQueueEdit(kind, item.id); });
      body.appendChild(txt);
      var pill = jobPill(item);
      if (pill) {
        pill.draggable = false;
        body.appendChild(pill);
      }
      if (item.days) {
        var due = dueIds.indexOf(item.id) !== -1;
        var sched = document.createElement("span");
        sched.className = "sched";
        sched.appendChild(icon("repeat"));
        sched.appendChild(document.createTextNode((due ? "Due today · " : "") + scheduleLabel(item.days)));
        li.classList.toggle("due", due);
        body.appendChild(sched);
      }

      li.addEventListener("dragstart", function (e) {
        e.dataTransfer.setData("text/plain", kind + ":" + item.id);
        e.dataTransfer.effectAllowed = "linkMove"; // move onto a day, link onto a job
        li.classList.add("dragging");
      });
      li.addEventListener("dragend", function () {
        li.classList.remove("dragging");
      });

      var send = document.createElement("button");
      send.className = "wbtn send";
      send.appendChild(icon("send"));
      send.dataset.tip = cfg.sendTitle + " (" + niceDay(currentDate) + ")";
      send.setAttribute("aria-label", cfg.sendTitle);
      send.addEventListener("click", function () { sendQueueItem(kind, item.id, currentDate); });

      var edit = document.createElement("button");
      edit.className = "wbtn edit";
      edit.appendChild(icon("pencil"));
      edit.dataset.tip = kind === "r" ? "Edit the text, its job, or the days it's due" : "Edit the text or set its job";
      edit.setAttribute("aria-label", "Edit " + QUEUE[kind].noun);
      edit.addEventListener("click", function () { startQueueEdit(kind, item.id); });

      var kill = document.createElement("button");
      kill.className = "wbtn kill";
      kill.appendChild(icon("x"));
      kill.dataset.tip = cfg.killTitle + " — you can Undo";
      kill.setAttribute("aria-label", cfg.killTitle);
      kill.addEventListener("click", function () { removeQueueItem(kind, item.id); });

      li.appendChild(grip);
      li.appendChild(body);
      li.appendChild(send);
      li.appendChild(edit);
      li.appendChild(kill);
      ul.appendChild(li);
    });
  }

  function renderWishlist() {
    $("wishCount").textContent = wishlist.length ? String(wishlist.length) : "";
    renderQueue("w", $("wishList"), {
      grip: "⣿",
      emptyText: "Nothing queued",
      sendTitle: "Log on open day",
      killTitle: "Delete from wishlist"
    });
  }

  function renderRecurring() {
    renderRemind();
    $("recCount").textContent = recurring.length ? String(recurring.length) : "";
    renderQueue("r", $("recList"), {
      grip: "⟳",
      emptyText: "No recurring tasks",
      sendTitle: "Log on open day, keep here",
      killTitle: "Delete recurring task"
    });
  }

  // ---------- actions ----------
  function addItem() {
    var input = $("newItem");
    var v = input.value.trim();
    if (v === "") return;
    var entry = { id: newId(), text: v };
    var jid = useJob($("newJob").value);
    if (jid) {
      entry.job = jid;
      setJobBox(jobById(jid).text); // tidy the box to the job's canonical name
    }
    items().push(entry);
    input.value = "";
    save();
    render();
    var last = $("itemList").lastElementChild;
    if (last) last.classList.add("new"); // slide-in for just the new entry
    input.focus();
  }

  // ---------- paste a list ----------
  // Pasting several lines (from an email, a notes app, a spreadsheet column)
  // into an empty box adds one item per line instead of one long run-on.
  var PASTE_MAX = 200;
  function pastedLines(e) {
    if (e.target.value.trim() !== "") return null; // adding to what's typed: paste as usual
    var text = (e.clipboardData && e.clipboardData.getData("text")) || "";
    var lines = text.split(/\r?\n/).map(function (l) {
      // drop list markers ("- ", "• ", "3. ", "[ ] "); a spreadsheet row's cells join up
      return l.replace(/\t+/g, " · ").replace(/^\s*(?:[-*•–—]\s+|\d{1,3}[.)]\s+|\[[ xX]?\]\s+)/, "").trim().slice(0, 1000);
    }).filter(function (l) { return l !== ""; });
    return lines.length > 1 ? lines : null;
  }
  function pasteMany(e, noun, add, saved, undo) {
    var lines = pastedLines(e);
    if (!lines) return;
    e.preventDefault();
    var extra = Math.max(0, lines.length - PASTE_MAX);
    var ids = lines.slice(0, PASTE_MAX).map(add);
    saved();
    render();
    toast("Added " + ids.length + " " + noun + " from your paste" + (extra ? " — the first " + PASTE_MAX + "; " + extra + " more were left out" : ""), function () {
      undo(ids);
      saved();
      render();
    });
  }
  $("newItem").addEventListener("paste", function (e) {
    var day = currentDate;
    var jid; // looked up on the first line, so an ordinary paste never creates a job
    pasteMany(e, "entries", function (text) {
      var entry = { id: newId(), text: text };
      if (jid === undefined) jid = useJob($("newJob").value) || null;
      if (jid) entry.job = jid;
      if (!data[day]) data[day] = [];
      data[day].push(entry);
      return entry.id;
    }, save, function (ids) {
      if (data[day]) data[day] = data[day].filter(function (it) { return ids.indexOf(it.id) === -1; });
    });
  });
  ["w", "r"].forEach(function (kind) {
    $(QUEUE[kind].input).addEventListener("paste", function (e) {
      var jid;
      pasteMany(e, kind === "w" ? "wishlist items" : "recurring tasks", function (text) {
        var item = { id: newId(), text: text };
        if (jid === undefined) jid = useJob(jobBoxes[kind].input.value) || null;
        if (jid) item.job = jid;
        queueList(kind).push(item);
        return item.id;
      }, function () { saveQueue(kind); }, function (ids) {
        var list = queueList(kind);
        for (var i = list.length - 1; i >= 0; i--) if (ids.indexOf(list[i].id) !== -1) list.splice(i, 1);
      });
    });
  });

  function removeItem(id) {
    var f = findEntry(id);
    if (!f) return;
    var day = f.day, i = f.index;
    var gone = data[day].splice(i, 1)[0];
    if (editingId === id) editingId = null;
    save();
    render();
    toast("Entry deleted", function () {
      if (!data[day]) data[day] = [];
      data[day].splice(Math.min(i, data[day].length), 0, gone);
      save();
      render();
    });
  }

  // Entries carry their job in brackets — except in the Job view, where
  // every line belongs to the job named in the heading.
  function dayAsText(iso, withHeading, onlyJob, onlyTag) {
    var list = (data[iso] || []).filter(function (it) {
      return (!onlyJob || it.job === onlyJob) && (!onlyTag || hasTag(it, onlyTag));
    });
    var lines = list.map(function (it) {
      var j = onlyJob ? "" : jobName(it);
      return (withHeading ? "- " : "") + it.text + (j ? " (" + j + ")" : "");
    });
    if (withHeading) lines.unshift(prettyDate(iso), "");
    return lines.join("\n");
  }

  // What the copy buttons copy follows the active view: day, week, or month.
  // The days the open Day, Week or Month view covers.
  function viewDays() {
    var days = [];
    if (view === "week") {
      for (var i = 0; i < 7; i++) days.push(shiftDay(weekStart(currentDate), i));
    } else if (view === "month") {
      var d = dateObj(currentDate);
      var n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      for (var day = 1; day <= n; day++) days.push(isoOf(new Date(d.getFullYear(), d.getMonth(), day)));
    } else {
      days.push(currentDate);
    }
    return days;
  }

  function viewAsText(withHeading) {
    if (view === "job") {
      var st = jobStats()[currentJob];
      if (!st) return "";
      var body = st.days.slice().sort().map(function (iso) {
        return dayAsText(iso, withHeading, currentJob);
      }).join(withHeading ? "\n\n" : "\n");
      return withHeading ? jobById(currentJob).text + "\n\n" + body : body;
    }
    if (view === "tag") {
      var ts = tagStats()[currentTag];
      if (!ts) return "";
      var tbody = ts.days.slice().sort().map(function (iso) {
        return dayAsText(iso, withHeading, null, currentTag);
      }).join(withHeading ? "\n\n" : "\n");
      return withHeading ? "#" + currentTag + "\n\n" + tbody : tbody;
    }
    // headed copies separate days with a blank line; Copy Items Only is
    // one line per entry, as its hint promises (and as the Job view does)
    return viewDays().filter(function (iso) {
      return (data[iso] || []).length > 0;
    }).map(function (iso) {
      return dayAsText(iso, withHeading);
    }).join(withHeading ? "\n\n" : "\n");
  }

  function copyText(text, doneMsg, emptyMsg) {
    if (text.trim() === "") { toast(emptyMsg || "Nothing to copy"); return; }
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); toast(doneMsg); }
      catch (e) { toast("Copy failed — select and copy manually"); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(doneMsg); }, fallback);
    } else {
      fallback();
    }
  }

  var toastTimer;
  // Pass an undo function to get an Undo button; those toasts linger longer.
  // The last undoable action stays undoable for a minute after its toast
  // fades: the Undo button and Ctrl+Z both run it, once.
  var lastUndo = null;
  var UNDO_WINDOW = 60000;
  function runUndo() {
    if (!lastUndo || Date.now() > lastUndo.until) { lastUndo = null; return false; }
    if (lastUndo.version !== dataVersion) {
      // something was saved since — undoing now would throw that work away
      lastUndo = null;
      toast("Nothing to undo — your log has changed since then");
      return true;
    }
    var fn = lastUndo.fn;
    lastUndo = null;
    clearTimeout(toastTimer);
    var t = $("toast");
    t.classList.remove("show");
    fn();
    if (!t.classList.contains("show")) toast("Undone");
    return true;
  }
  function toast(msg, undo, ms) {
    var t = $("toast");
    t.textContent = "";
    t.appendChild(document.createTextNode(msg));
    if (undo) {
      lastUndo = { fn: undo, until: Date.now() + UNDO_WINDOW, version: dataVersion };
      var b = document.createElement("button");
      b.className = "undo";
      b.textContent = "Undo";
      b.dataset.tip = "Undo — Ctrl+Z works for a minute afterwards";
      b.addEventListener("click", runUndo);
      t.appendChild(b);
    }
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, ms || (undo ? 6000 : 2600));
  }

  function downloadFile(name, content, mime) {
    var blob = new Blob([content], { type: mime });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  }

  // ---------- backups ----------
  // Docket's data lives only in this browser, so the Backup section shows
  // when the last export was and turns into a gentle reminder when the log
  // has grown since and it's been a while (or there's never been one).
  var BACKUP_KEY = "track.lastbackup.v1";
  var BACKUP_DAYS = 14;
  function noteBackup() {
    setPref(BACKUP_KEY, JSON.stringify({ at: todayISO(), entries: entryTotals().n }));
    renderBackupStatus();
  }
  function renderBackupStatus() {
    var el = $("backupStat");
    var last = null;
    try { last = JSON.parse(readStore(BACKUP_KEY) || "null"); } catch (e) { last = null; }
    var n = entryTotals().n;
    var days = last && last.at ? Math.round((dateObj(todayISO()) - dateObj(last.at)) / 86400000) : null;
    var due = last ? days >= BACKUP_DAYS && n !== last.entries : n >= 20;
    el.textContent = !last ? (n ? "No backup yet" + (due ? " — export one to keep your log safe" : "") : "")
      : "Last backup " + (days === 0 ? "today" : days === 1 ? "yesterday" : days + " days ago") +
        (due ? " — time for a fresh one" : "");
    el.classList.toggle("due", due);
    // while auto-backup is saving, its own line says everything
    el.hidden = el.textContent === "" || auto.state === "on";
  }

  // ---------- automatic backup to a folder ----------
  // Where the browser allows it (Chrome and Edge on a computer), Docket can
  // keep a backup file in a folder the user picks — OneDrive or Dropbox
  // makes that an off-device copy. Each change is written a moment later to
  // that day's docket-backup-YYYY-MM-DD.json, and only the newest
  // AUTO_KEEP of those files are kept. The folder handle lives in
  // IndexedDB, the only storage that can hold one. The browser may ask
  // again for permission in a later session: auto-backup then pauses
  // and shows a Resume button, since asking needs a click.
  var AUTO_FILE = /^docket-backup-\d{4}-\d{2}-\d{2}\.json$/;
  var AUTO_KEEP = 30;
  var AUTO_DELAY = 2000;
  var auto = {
    supported: typeof window.showDirectoryPicker === "function" && "indexedDB" in window,
    dir: null,      // the chosen folder (FileSystemDirectoryHandle)
    state: "off",   // off | on | paused (needs permission) | error
    at: null,       // when the last write finished
    timer: null,
    busy: false,
    again: false
  };

  // Docket's IndexedDB: "kv" holds the backup folder handle, "photos" the
  // photos on entries. Each call opens, runs one transaction and closes, so
  // an upgrade in another tab is never blocked for long.
  var IDB_VERSION = 2;
  function idb(storeName, mode, op) {
    return new Promise(function (resolve, reject) {
      var open;
      try { open = indexedDB.open("docket", IDB_VERSION); } catch (e) { reject(e); return; }
      open.onupgradeneeded = function () {
        var db = open.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos", { keyPath: "id" });
      };
      open.onerror = function () { reject(open.error); };
      open.onblocked = function () { reject(new Error("Docket is upgrading in another tab")); };
      open.onsuccess = function () {
        var db = open.result;
        db.onversionchange = function () { db.close(); };
        var tx, req;
        try {
          tx = db.transaction(storeName, mode);
          req = op(tx.objectStore(storeName));
        } catch (e) { db.close(); reject(e); return; }
        tx.oncomplete = function () { db.close(); resolve(req ? req.result : undefined); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      };
    });
  }
  // One small key-value store for the folder handle.
  function handleStore(mode, op) { return idb("kv", mode, op); }

  async function autoAllowed(ask) {
    var opts = { mode: "readwrite" };
    if ((await auto.dir.queryPermission(opts)) === "granted") return true;
    return ask && (await auto.dir.requestPermission(opts)) === "granted";
  }

  function scheduleAutoBackup() {
    if (!auto || !auto.dir || auto.state === "paused") return; // writes during start-up come before auto exists
    clearTimeout(auto.timer);
    auto.timer = setTimeout(writeAutoBackup, AUTO_DELAY);
  }

  // Writes are one at a time; a change during a write queues one more.
  async function writeAutoBackup() {
    clearTimeout(auto.timer);
    auto.timer = null;
    var dir = auto.dir;
    if (!dir) return;
    if (auto.busy) { auto.again = true; return; }
    auto.busy = true;
    var state;
    try {
      if (!(await autoAllowed(false))) {
        state = "paused";
      } else {
        var file = await dir.getFileHandle("docket-backup-" + todayISO() + ".json", { create: true });
        var out = await file.createWritable();
        await out.write(backupJSON());
        await out.close();
        await writeAutoPhotos(dir);
        await pruneAutoBackups(dir);
        state = "on";
      }
    } catch (e) {
      state = "error";
    }
    auto.busy = false;
    // turned off or moved to another folder meanwhile: this result is stale
    if (auto.dir !== dir) { if (auto.again) { auto.again = false; scheduleAutoBackup(); } return; }
    auto.state = state;
    if (state === "on") { auto.at = new Date(); noteBackup(); }
    renderAutoBackup();
    renderBackupStatus();
    if (auto.again) { auto.again = false; scheduleAutoBackup(); }
  }

  // Only Docket's own dated files are ever removed, oldest first.
  async function pruneAutoBackups(dir) {
    var names = [];
    var it = dir.values();
    for (var r = await it.next(); !r.done; r = await it.next()) {
      if (r.value.kind === "file" && AUTO_FILE.test(r.value.name)) names.push(r.value.name);
    }
    names.sort();
    while (names.length > AUTO_KEEP) await dir.removeEntry(names.shift());
  }

  async function chooseAutoFolder() {
    var dir;
    try {
      dir = await window.showDirectoryPicker({ id: "docket-backup", mode: "readwrite", startIn: "documents" });
    } catch (e) {
      return; // the picker was cancelled
    }
    auto.dir = dir;
    auto.state = "on";
    try {
      await handleStore("readwrite", function (st) { return st.put(dir, "backupDir"); });
    } catch (e) {
      toast("Auto-backup is on for now, but this browser can't remember the folder next time");
    }
    await writeAutoBackup();
    $("autoOffBtn").focus(); // the button that was clicked is gone now
    if (auto.state === "on") toast("Auto-backup on — every change is saved to “" + dir.name + "”");
    else if (auto.state === "error") toast("Couldn't write to “" + dir.name + "” — try another folder");
  }

  async function resumeAutoBackup() {
    try {
      if (await autoAllowed(true)) { auto.state = "on"; await writeAutoBackup(); }
      else toast("The browser didn't allow it — auto-backup stays paused");
    } catch (e) {
      auto.state = "error";
    }
    renderAutoBackup();
  }

  async function stopAutoBackup() {
    var name = auto.dir ? auto.dir.name : "";
    clearTimeout(auto.timer);
    auto.dir = null;
    auto.state = "off";
    auto.at = null;
    // the screen answers at once; forgetting the folder can finish after
    renderAutoBackup();
    renderBackupStatus();
    $("autoOnBtn").focus(); // the button that was clicked is gone now
    toast("Auto-backup off — the files already in “" + name + "” stay there");
    try { await handleStore("readwrite", function (st) { return st.delete("backupDir"); }); } catch (e) { /* nothing stored */ }
  }

  function renderAutoBackup() {
    var box = $("autoBackup");
    box.hidden = !auto.supported;
    if (!auto.supported) return;
    var name = auto.dir ? "“" + auto.dir.name + "”" : "";
    var stat = $("autoStat");
    stat.className = "autostat " + auto.state;
    stat.textContent = auto.state === "on"
      ? "Auto-backup to " + name + (auto.at ? " · saved " + auto.at.toTimeString().slice(0, 5) : "")
      : auto.state === "paused" ? "Auto-backup to " + name + " is paused — the browser needs your OK"
      : auto.state === "error" ? "Couldn't save to " + name + " — it may have moved. Pick the folder again"
      : "";
    stat.hidden = auto.state === "off";
    $("autoOnBtn").hidden = auto.state !== "off";
    $("autoResumeBtn").hidden = auto.state !== "paused";
    $("autoChangeBtn").hidden = auto.state === "off" || auto.state === "paused";
    $("autoOffBtn").hidden = auto.state === "off";
  }

  // On start, pick up a folder chosen in an earlier session.
  async function loadAutoBackup() {
    if (!auto.supported) return;
    try {
      var dir = await handleStore("readonly", function (st) { return st.get("backupDir"); });
      if (dir) {
        auto.dir = dir;
        auto.state = (await autoAllowed(false)) ? "on" : "paused";
        if (auto.state === "on") scheduleAutoBackup();
      }
    } catch (e) {
      auto.dir = null;
      auto.state = "off";
    }
    renderAutoBackup();
    renderBackupStatus();
  }

  // ---------- photos on entries ----------
  // Snap the work on site and keep it with the entry. A photo is shrunk to
  // at most PHOTO_EDGE px on its long side (a phone photo of several MB
  // becomes a few hundred KB) plus a small thumbnail, and both are kept in
  // IndexedDB — localStorage is far too small for pictures. The entry only
  // holds the photo ids. Removing a photo or an entry leaves the picture in
  // place so Undo can bring it back; pictures nothing points at any more are
  // tidied away when Docket next starts (tidyPhotos).
  var PHOTO_EDGE = 1600, THUMB_EDGE = 360, PHOTO_QUALITY = 0.82, THUMB_QUALITY = 0.72;
  var PHOTO_TYPES = /^image\/(jpeg|png|webp)$/;
  var PHOTO_FILE = /^(p[\w-]{4,40})\.(jpe?g|png|webp)$/i;
  var photosOK = "indexedDB" in window && !!window.HTMLCanvasElement && !!HTMLCanvasElement.prototype.toBlob;
  var photoTarget = null;   // the entry the file picker was opened for
  var thumbWaits = {};      // photo id -> Promise of an object URL (or null when it isn't here)

  function referencedPhotoIds() {
    var seen = {}, out = [];
    Object.keys(data).forEach(function (d) {
      (data[d] || []).forEach(function (it) {
        (it.photos || []).forEach(function (id) { if (!seen[id]) { seen[id] = true; out.push(id); } });
      });
    });
    return out;
  }
  function getPhoto(id) { return idb("photos", "readonly", function (st) { return st.get(id); }); }
  function photoBlob(rec, thumb) {
    return new Blob([thumb && rec.thumb ? rec.thumb : rec.data], { type: thumb && rec.thumb ? "image/jpeg" : rec.type || "image/jpeg" });
  }
  function thumbURL(id) {
    if (!thumbWaits[id]) {
      thumbWaits[id] = getPhoto(id).then(function (rec) {
        if (!rec) { delete thumbWaits[id]; return null; } // not here (yet): ask again next time
        return URL.createObjectURL(photoBlob(rec, true));
      }, function () { delete thumbWaits[id]; return null; });
    }
    return thumbWaits[id];
  }
  // An <img> that fills in once its thumbnail is read, or shows that the
  // photo isn't on this device (a backup restored without its photos).
  function thumbImg(id, alt) {
    var img = document.createElement("img");
    img.alt = alt;
    img.decoding = "async";
    img.draggable = false;
    thumbURL(id).then(function (url) {
      if (url) img.src = url;
      else img.parentNode && img.parentNode.classList.add("missing");
    });
    return img;
  }
  // The photos under an entry in the Day view: up to four, then "+N".
  function photoStrip(item) {
    var strip = document.createElement("div");
    strip.className = "photos";
    var n = item.photos.length, shown = n > 4 ? 3 : n;
    item.photos.slice(0, shown).forEach(function (id, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "thumb";
      b.setAttribute("aria-label", "Photo " + (i + 1) + " of " + n + " — open");
      b.dataset.tip = "Open the photo";
      b.appendChild(thumbImg(id, ""));
      b.addEventListener("click", function () { openPhoto(item.id, i); });
      strip.appendChild(b);
    });
    if (n > shown) {
      var more = document.createElement("button");
      more.type = "button";
      more.className = "thumb more";
      more.textContent = "+" + (n - shown);
      more.setAttribute("aria-label", "All " + n + " photos");
      more.addEventListener("click", function () { openPhoto(item.id, shown); });
      strip.appendChild(more);
    }
    return strip;
  }
  // In the compact rows (Week, Job and Tag views): a camera and a count.
  function photoBadge(item) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "pbadge";
    b.appendChild(icon("camera"));
    b.appendChild(document.createTextNode(String(item.photos.length)));
    b.dataset.tip = "See the " + plural(item.photos.length, "photo", "photos") + " on this entry";
    b.setAttribute("aria-label", plural(item.photos.length, "photo", "photos") + " — open");
    b.addEventListener("click", function (e) { e.stopPropagation(); openPhoto(item.id, 0); });
    b.addEventListener("dblclick", function (e) { e.stopPropagation(); });
    return b;
  }
  function photoButton(item) {
    var cam = document.createElement("button");
    cam.className = "icon cam";
    cam.dataset.tip = "Add a photo — take one or pick from your photos";
    cam.setAttribute("aria-label", "Add a photo to this entry");
    cam.appendChild(icon("camera"));
    cam.addEventListener("click", function () { pickPhotos(item.id); });
    return cam;
  }

  function pickPhotos(entryId) {
    if (!photosOK) { toast("This browser can't keep photos"); return; }
    photoTarget = entryId;
    $("photoInput").click();
  }
  $("photoInput").addEventListener("change", function () {
    var files = Array.prototype.slice.call(this.files || []);
    this.value = "";
    if (photoTarget && files.length) addPhotos(photoTarget, files);
  });

  function loadImage(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("unreadable image")); };
      img.src = url;
    });
  }
  // The picture drawn at most `edge` px on its long side, as a JPEG. The
  // browser applies the camera's rotation when it decodes the image.
  function shrink(img, edge, quality) {
    var w = img.naturalWidth, h = img.naturalHeight;
    var k = Math.min(1, edge / Math.max(w, h));
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    var g = c.getContext("2d");
    g.fillStyle = "#fff"; // a transparent PNG gets a white page, not black
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, c.width, c.height);
    return new Promise(function (resolve, reject) {
      c.toBlob(function (b) { if (b) resolve({ blob: b, w: c.width, h: c.height }); else reject(new Error("couldn't encode")); }, "image/jpeg", quality);
    });
  }
  function bytes(blob) { return new Response(blob).arrayBuffer(); }
  async function makePhoto(file, id) {
    var img = await loadImage(file);
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("empty image");
    var full = await shrink(img, PHOTO_EDGE, PHOTO_QUALITY);
    var small = await shrink(img, THUMB_EDGE, THUMB_QUALITY);
    return { id: id || "p" + newId(), type: "image/jpeg", w: full.w, h: full.h, at: Date.now(),
      data: await bytes(full.blob), thumb: await bytes(small.blob) };
  }
  function isImageFile(f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name); }

  async function addPhotos(entryId, files) {
    var f = findEntry(entryId);
    if (!f) return;
    var room = PHOTOS_PER_ENTRY - (f.item.photos || []).length;
    var images = files.filter(isImageFile);
    if (!images.length) { toast("That isn't a photo — pick a picture file"); return; }
    if (room <= 0) { toast("An entry holds up to " + PHOTOS_PER_ENTRY + " photos — remove one to add another"); return; }
    var skipped = Math.max(0, images.length - room);
    images = images.slice(0, room);
    toast(images.length === 1 ? "Adding the photo…" : "Adding " + images.length + " photos…", null, 20000);
    var ids = [], failed = 0, full = false;
    for (var i = 0; i < images.length; i++) {
      try {
        var rec = await makePhoto(images[i]);
        await idb("photos", "readwrite", function (st) { return st.put(rec); });
        ids.push(rec.id);
      } catch (e) {
        if (e && e.name === "QuotaExceededError") { full = true; break; }
        failed++;
      }
    }
    f = findEntry(entryId); // it may have moved, or gone, while the photos were made
    if (!f || !ids.length) {
      toast(full ? "The browser is out of space for photos — export a backup, then remove some"
        : !f ? "That entry was deleted, so the photo wasn't kept"
        : "Couldn't read that photo — try a JPEG or PNG (some phones save HEIC, which browsers can't open)", null, 8000);
      return;
    }
    var item = f.item;
    item.photos = (item.photos || []).concat(ids);
    save();
    render();
    var msg = ids.length === 1 ? "Photo added" : ids.length + " photos added";
    if (failed) msg += " · " + failed + " couldn't be read";
    if (skipped) msg += " · " + skipped + " left out (" + PHOTOS_PER_ENTRY + " per entry)";
    if (full) msg += " · the browser ran out of space";
    toast(msg, function () {
      var g = findEntry(entryId);
      if (!g) return;
      g.item.photos = (g.item.photos || []).filter(function (id) { return ids.indexOf(id) === -1; });
      if (!g.item.photos.length) delete g.item.photos;
      save();
      render();
    });
  }

  // ---- the photo viewer ----
  var viewer = { entry: null, index: 0, url: null, opener: null };
  function openPhoto(entryId, index) {
    if (!findEntry(entryId)) return;
    if (!$("photoOverlay").classList.contains("open")) viewer.opener = document.activeElement;
    viewer.entry = entryId;
    viewer.index = index;
    $("photoOverlay").classList.add("open");
    showPhoto();
    $("photoClose").focus();
  }
  function closePhoto() {
    $("photoOverlay").classList.remove("open");
    if (viewer.url) { URL.revokeObjectURL(viewer.url); viewer.url = null; }
    $("photoImg").removeAttribute("src");
    var back = viewer.opener && document.contains(viewer.opener) && viewer.opener.offsetParent !== null ? viewer.opener : null;
    viewer.entry = null;
    viewer.opener = null;
    if (back) back.focus();
  }
  function showPhoto() {
    var f = findEntry(viewer.entry);
    var list = f && f.item.photos ? f.item.photos : [];
    if (!list.length) { closePhoto(); return; }
    viewer.index = Math.max(0, Math.min(viewer.index, list.length - 1));
    var id = list[viewer.index];
    $("photoTitle").textContent = list.length === 1 ? "Photo" : "Photo " + (viewer.index + 1) + " of " + list.length;
    $("photoCap").textContent = f.item.text + " — " + niceDay(f.day) + (jobName(f.item) ? " · " + jobName(f.item) : "");
    $("photoPrev").disabled = viewer.index === 0;
    $("photoNext").disabled = viewer.index === list.length - 1;
    $("photoPrev").hidden = $("photoNext").hidden = list.length === 1;
    var img = $("photoImg");
    var fig = img.parentNode;
    fig.classList.remove("missing");
    fig.classList.add("loading");
    if (viewer.url) { URL.revokeObjectURL(viewer.url); viewer.url = null; }
    img.removeAttribute("src");
    img.alt = "Photo for “" + f.item.text + "”";
    getPhoto(id).then(function (rec) {
      if (viewer.entry !== f.item.id || (f.item.photos || [])[viewer.index] !== id) return; // moved on meanwhile
      fig.classList.remove("loading");
      if (!rec) { fig.classList.add("missing"); $("photoSave").disabled = true; return; }
      viewer.url = URL.createObjectURL(photoBlob(rec, false));
      img.src = viewer.url;
      $("photoSave").disabled = false;
    }, function () {
      fig.classList.remove("loading");
      fig.classList.add("missing");
      $("photoSave").disabled = true;
    });
  }
  function stepPhoto(dir) {
    var f = findEntry(viewer.entry);
    if (!f || !f.item.photos) return;
    var i = viewer.index + dir;
    if (i < 0 || i >= f.item.photos.length) return;
    viewer.index = i;
    showPhoto();
  }
  function removePhoto() {
    var f = findEntry(viewer.entry);
    if (!f || !f.item.photos) return;
    var entryId = f.item.id, i = viewer.index, id = f.item.photos[i];
    f.item.photos.splice(i, 1);
    if (!f.item.photos.length) delete f.item.photos;
    save();
    render();
    if (f.item.photos) showPhoto(); else closePhoto();
    toast("Photo removed", function () {
      var g = findEntry(entryId);
      if (!g) return;
      var list = g.item.photos || [];
      list.splice(Math.min(i, list.length), 0, id);
      g.item.photos = list;
      save();
      render();
    });
  }
  function savePhotoCopy() {
    var f = findEntry(viewer.entry);
    if (!f || !f.item.photos) return;
    var n = viewer.index + 1;
    getPhoto(f.item.photos[viewer.index]).then(function (rec) {
      if (!rec) return;
      downloadFile("docket-" + f.day + "-photo-" + n + ".jpg", photoBlob(rec, false), rec.type || "image/jpeg");
    });
  }
  $("photoClose").addEventListener("click", closePhoto);
  $("photoPrev").addEventListener("click", function () { stepPhoto(-1); });
  $("photoNext").addEventListener("click", function () { stepPhoto(1); });
  $("photoRemove").addEventListener("click", removePhoto);
  $("photoSave").addEventListener("click", savePhotoCopy);
  $("photoOverlay").addEventListener("click", function (e) { if (e.target === this) closePhoto(); });

  // ---- photos in backups ----
  function toBase64(buf) {
    var b = new Uint8Array(buf), out = "";
    for (var i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(out);
  }
  function fromBase64(str) {
    var bin = atob(str), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b.buffer;
  }
  /** Every photo the log points at, for Export JSON: { id: {type, w, h, data, thumb} }. */
  async function photoPayload() {
    var ids = referencedPhotoIds(), out = {}, missing = 0;
    for (var i = 0; i < ids.length; i++) {
      var rec = await getPhoto(ids[i]);
      if (!rec) { missing++; continue; }
      out[rec.id] = { type: rec.type || "image/jpeg", w: rec.w, h: rec.h, data: toBase64(rec.data) };
      if (rec.thumb) out[rec.id].thumb = toBase64(rec.thumb);
    }
    return { photos: out, missing: missing };
  }
  // A backup's "_photos" section into IndexedDB. Returns at once with how
  // many there are; `done` settles with how many couldn't be stored.
  var PHOTO_B64_MAX = 20 * 1024 * 1024;
  function storeImportedPhotos(section) {
    var recs = [];
    if (section && typeof section === "object" && !Array.isArray(section) && photosOK) {
      Object.keys(section).forEach(function (id) {
        var p = section[id];
        if (!PHOTO_ID.test(id) || !p || typeof p.data !== "string" || p.data.length > PHOTO_B64_MAX) return;
        var type = typeof p.type === "string" && PHOTO_TYPES.test(p.type) ? p.type : "image/jpeg";
        try {
          var rec = { id: id, type: type, at: Date.now(), data: fromBase64(p.data) };
          if (typeof p.thumb === "string" && p.thumb.length <= PHOTO_B64_MAX) rec.thumb = fromBase64(p.thumb);
          if (typeof p.w === "number") rec.w = p.w;
          if (typeof p.h === "number") rec.h = p.h;
          recs.push(rec);
        } catch (e) { /* not base64: skipped */ }
      });
    }
    var done = (async function () {
      var failed = 0;
      for (var i = 0; i < recs.length; i++) {
        try {
          await idb("photos", "readwrite", function (st) { return st.put(recs[i]); });
          delete thumbWaits[recs[i].id];
        } catch (e) { failed++; }
      }
      return failed;
    })();
    return { count: recs.length, done: done };
  }
  // Photo files picked with Import JSON (from an auto-backup's photos
  // folder). Only files named like a Docket photo are taken.
  async function importPhotoFiles(files) {
    var stored = 0, skipped = 0;
    for (var i = 0; i < files.length; i++) {
      var m = PHOTO_FILE.exec(files[i].name);
      if (!m) { skipped++; continue; }
      try {
        var rec = await makePhoto(files[i], m[1]);
        await idb("photos", "readwrite", function (st) { return st.put(rec); });
        delete thumbWaits[rec.id];
        stored++;
      } catch (e) { skipped++; }
    }
    return { stored: stored, skipped: skipped };
  }
  // Auto-backup writes each photo once, as photos/<id>.jpg beside the
  // dated backups; files already there are left alone and never pruned.
  var autoPhotos = { dir: null, listed: false, have: {} };
  async function writeAutoPhotos(dir) {
    var ids = referencedPhotoIds();
    if (!ids.length) return;
    if (autoPhotos.dir !== dir) autoPhotos = { dir: dir, listed: false, have: {} };
    var sub = await dir.getDirectoryHandle("photos", { create: true });
    if (!autoPhotos.listed) {
      var it = sub.values();
      for (var r = await it.next(); !r.done; r = await it.next()) {
        var m = r.value.kind === "file" && PHOTO_FILE.exec(r.value.name);
        if (m) autoPhotos.have[m[1]] = true;
      }
      autoPhotos.listed = true;
    }
    for (var i = 0; i < ids.length; i++) {
      if (autoPhotos.have[ids[i]]) continue;
      var rec = await getPhoto(ids[i]);
      if (!rec) continue;
      var fh = await sub.getFileHandle(ids[i] + ".jpg", { create: true });
      var out = await fh.createWritable();
      await out.write(photoBlob(rec, false));
      await out.close();
      autoPhotos.have[ids[i]] = true;
    }
  }
  // At start-up: pictures that no entry points at are removed, unless they
  // are under an hour old (another tab may be about to save the entry).
  async function tidyPhotos() {
    if (!photosOK || storageBlocked) return;
    try {
      var keep = {};
      referencedPhotoIds().forEach(function (id) { keep[id] = true; });
      var all = await idb("photos", "readonly", function (st) { return st.getAllKeys(); });
      var cutoff = Date.now() - 3600000;
      for (var i = 0; i < all.length; i++) {
        if (keep[all[i]]) continue;
        var rec = await getPhoto(all[i]);
        if (rec && !keep[rec.id] && (rec.at || 0) < cutoff) {
          await idb("photos", "readwrite", function (st) { return st.delete(rec.id); });
        }
      }
    } catch (e) { /* tidying can wait for another day */ }
  }

  // ---------- whole-state snapshots ----------
  // Big changes (Clear data, imports) are undone by putting back a copy of
  // everything taken just before. The version check in runUndo makes sure
  // that only happens while nothing newer has been saved.
  function snapshotState() {
    return JSON.stringify({ data: data, jobs: jobs, wishlist: wishlist, recurring: recurring });
  }
  function restoreState(snap) {
    var s = JSON.parse(snap);
    data = s.data;
    jobs = s.jobs;
    wishlist = s.wishlist;
    recurring = s.recurring;
    save();
    saveJobs();
    saveWishlist();
    saveRecurring();
    render();
  }

  // An imported schedule lands on the matching recurring task (same words,
  // same job), unless that task already has one of its own.
  function fillDays(text, jobId, days) {
    var same = recurring.filter(function (it) { return it.text === text; });
    var it = same.find(function (r) { return (jobById(r.job) ? r.job : null) === (jobId || null); }) || same[0];
    if (it && !it.days) it.days = days;
  }

  // ---------- CSV ----------
  // Handles quoted fields, "" escapes, CRLF, and auto-detects , ; or tab.
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1); // strip BOM
    var firstLine = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n"));
    var delim = ",";
    var best = (firstLine.match(/,/g) || []).length;
    [[";", (firstLine.match(/;/g) || []).length], ["\t", (firstLine.match(/\t/g) || []).length]]
      .forEach(function (c) { if (c[1] > best) { best = c[1]; delim = c[0]; } });

    var rows = [], row = [], field = "", inQ = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQ = false;
        } else field += c;
      } else if (c === '"') {
        inQ = true;
      } else if (c === delim) {
        row.push(field); field = "";
      } else if (c === "\n") {
        row.push(field); rows.push(row); row = []; field = "";
      } else if (c !== "\r") {
        field += c;
      }
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) {
      return r.some(function (f) { return f.trim() !== ""; });
    });
  }

  // CSV injection guard: spreadsheet apps run a cell that starts with = + - @
  // (or a tab / carriage return) as a formula, so a shared export could carry
  // one. Such cells are written with a leading apostrophe, which Excel and
  // Sheets show as plain text; importing strips it again, so round trips are
  // exact. (OWASP "CSV Injection" guidance.)
  var FORMULA_START = /^[=+\-@\t\r]/;
  function csvSafe(s) { return FORMULA_START.test(s) ? "'" + s : s; }
  function csvUnsafe(s) { return s.charAt(0) === "'" && FORMULA_START.test(s.slice(1)) ? s.slice(1) : s; }

  function csvQuote(s) {
    return /[",;\t\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportCSV() {
    var days = Object.keys(data).sort();
    if (days.length === 0 && jobs.length === 0 && wishlist.length === 0 && recurring.length === 0) {
      toast("Nothing to export");
      return;
    }
    var lines = ["Date,Task,Job,Repeats"];
    var used = {};
    function row(first, it) {
      if (jobById(it.job)) used[it.job] = true;
      lines.push(first + "," + csvQuote(csvSafe(it.text)) + "," + csvQuote(csvSafe(jobName(it))) +
        (it.days ? "," + scheduleLabel(it.days) : ""));
    }
    days.forEach(function (d) {
      data[d].forEach(function (it) { row(d, it); });
    });
    // The lists ride along with "Wishlist" / "Recurring" in the Date column;
    // a recurring task's schedule goes in Repeats ("Every Friday", "Weekdays").
    wishlist.forEach(function (it) { row("Wishlist", it); });
    recurring.forEach(function (it) { row("Recurring", it); });
    // Jobs nothing points at still belong in the export: a row with only
    // the Job column recreates them on import. "Archived" in the Date
    // column marks a job as archived.
    jobs.forEach(function (j) {
      if (j.archived) lines.push("Archived,," + csvQuote(csvSafe(j.text)));
      else if (!used[j.id]) lines.push(",," + csvQuote(csvSafe(j.text)));
    });
    // BOM so Excel opens it as UTF-8
    downloadFile("docket-export-" + todayISO() + ".csv", "﻿" + lines.join("\r\n"), "text/csv");
    noteBackup();
    toast("CSV exported");
  }

  // Expected shape: one entry per row — date in the first column, task in the
  // second (extra columns are appended to the task). A header row naming the
  // third column "Job" (or Project/Client) makes that column the entry's job,
  // and a fourth headed "Repeats" holds recurring tasks' schedules.
  // Merges, skips duplicates.
  // Docket's own backups are a few MB even after years of use; anything far
  // bigger is the wrong file, and reading it would freeze the page.
  var IMPORT_MAX = 25 * 1024 * 1024;       // CSV: years of entries come to a few MB
  var IMPORT_MAX_JSON = 250 * 1024 * 1024; // a JSON backup can carry photos
  function tooBig(file, max) {
    if (file.size <= (max || IMPORT_MAX)) return false;
    toast("That file is too large to be a Docket backup (" + Math.round(file.size / 1048576) + " MB) — nothing was imported");
    return true;
  }

  function importCSV(file) {
    if (tooBig(file)) return;
    var reader = new FileReader();
    reader.onload = function () {
      var rows = parseCSV(String(reader.result));
      if (rows.length === 0) { toast("CSV is empty"); return; }
      var before = snapshotState();
      var undoImport = function () { restoreState(before); toast("Import undone"); };
      var LIST_ROW = /^(wishlist|recurring)$/i;
      var first = String(rows[0][0] || "").trim();
      var start = parseDateFlexible(first) || LIST_ROW.test(first) ? 0 : 1; // skip header row
      var jobCol = start === 1 && /^(job|project|client|group)$/i.test(String(rows[0][2] || "").trim());
      var repCol = jobCol && /^(repeats?|schedule|due)$/i.test(String(rows[0][3] || "").trim());
      var added = 0, skipped = 0, filled = 0, daysTouched = {};
      var ctx = newImport(jobCol);
      var listAdded = { w: 0, r: 0 };
      var jobsBefore = jobs.length;
      var hadJob = {};
      jobs.forEach(function (j) { hadJob[j.id] = true; });
      for (var i = start; i < rows.length; i++) {
        var day = parseDateFlexible(rows[i][0]);
        var cells = rows[i].map(function (f) { return csvUnsafe(f.trim()); });
        var repeats = repCol ? parseSchedule(cells.splice(3, 1)[0]) : null;
        var jobText = jobCol ? cleanJobName(cells[2]) : "";
        if (jobCol) cells.splice(2, 1);
        var text = cells.slice(1)
          .filter(function (f) { return f !== ""; })
          .join(", ");
        // a job-only row (no date, no task) is a job with nothing logged yet;
        // "Archived" in the date column archives it, if this import made it
        if (jobText && text === "" && (cells[0] === "" || /^archived( job)?$/i.test(cells[0]))) {
          var jid = ensureJob(jobText);
          if (cells[0] !== "" && !hadJob[jid]) jobById(jid).archived = true;
          continue;
        }
        var listKind = LIST_ROW.test(cells[0]) ? cells[0].charAt(0).toLowerCase() : null;
        if ((!day && !listKind) || text === "") { skipped++; continue; }
        var target = listKind ? queueList(listKind) : (data[day] || (data[day] = []));
        var rowJob = ensureJob(jobText);
        var result = mergeItem(target, text, rowJob, ctx);
        if (listKind === "r" && repeats) fillDays(text, rowJob, repeats);
        if (result === "dup") { skipped++; continue; }
        if (result === "updated") { filled++; continue; }
        if (listKind) { listAdded[listKind]++; continue; }
        daysTouched[day] = true;
        added++;
      }
      save();
      saveJobs();
      saveWishlist();
      saveRecurring();
      render();
      var dayCount = Object.keys(daysTouched).length;
      var newJobs = jobs.length - jobsBefore;
      var jobNote = (newJobs ? " · " + newJobs + " new job" + (newJobs === 1 ? "" : "s") : "") +
        (listAdded.w ? " · " + listAdded.w + " to the wishlist" : "") +
        (listAdded.r ? " · " + listAdded.r + " recurring" : "") +
        (filled ? " · " + filled + " given their job" : "");
      if (added === 0 && (newJobs || listAdded.w || listAdded.r || filled)) {
        toast("Imported" + jobNote.replace(/^ ·/, "") + (skipped ? " — " + skipped + " skipped" : ""), undoImport, 15000);
      } else if (added === 0) {
        toast("Nothing imported — " + skipped + " row" + (skipped === 1 ? "" : "s") + " skipped (duplicate or unreadable)" + jobNote);
      } else {
        toast("Imported " + added + " entr" + (added === 1 ? "y" : "ies") +
          " across " + dayCount + " day" + (dayCount === 1 ? "" : "s") + jobNote +
          (skipped ? " — " + skipped + " skipped" : ""), undoImport, 15000);
      }
    };
    reader.readAsText(file);
  }

  // ---------- JSON backup ----------
  // The backup file: every day of the log by date, plus the lists and jobs.
  // The same text is what Export JSON downloads and auto-backup writes.
  // Entries name their photos by id; Export JSON also carries the photos
  // themselves (photos: the "_photos" section, from photoPayload), so one
  // file restores everything. Auto-backup leaves them out and writes each
  // photo once into a photos folder beside its backups instead.
  function backupJSON(photos) {
    var payload = {};
    Object.keys(data).forEach(function (d) { payload[d] = data[d]; });
    payload._wishlist = wishlist;
    payload._recurring = recurring;
    payload._jobs = jobs;
    if (photos) payload._photos = photos;
    payload._docket = { version: 3, exported: new Date().toISOString() };
    return JSON.stringify(payload, null, 2);
  }
  async function exportData() {
    var text = null, note = "";
    if (referencedPhotoIds().length) {
      try {
        var got = await photoPayload();
        text = backupJSON(got.photos);
        if (got.missing) note = " — " + plural(got.missing, "photo wasn't", "photos weren't") + " on this device, so " + (got.missing === 1 ? "it isn't" : "they aren't") + " in it";
      } catch (e) {
        note = " — but the photos couldn't be read, so they aren't in it";
      }
    }
    downloadFile("docket-backup-" + todayISO() + ".json", text || backupJSON(), "application/json");
    noteBackup();
    toast("Backup exported" + note, null, note ? 7000 : 0);
  }

  function importData(file) {
    if (tooBig(file, IMPORT_MAX_JSON)) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var incoming = JSON.parse(reader.result);
        if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
          throw new Error("bad format");
        }
        var added = 0, filled = 0, pics = 0;
        var before = snapshotState();
        var ctx = newImport(Array.isArray(incoming._jobs));
        // Jobs merge by name; the backup's job ids are mapped onto local ones.
        var jobMap = {};
        if (Array.isArray(incoming._jobs)) {
          incoming._jobs.forEach(function (j) {
            if (!j || typeof j.text !== "string" || typeof j.id !== "string") return;
            var had = !!jobByName(j.text);
            var local = ensureJob(j.text, j.color);
            if (local) { jobMap[j.id] = local; if (!had) added++; }
            if (local && !had && j.archived === true) jobById(local).archived = true;
          });
        }
        // Entries, wishlist and recurring all merge by the same rule.
        function mergeAll(incomingList, target) {
          if (!Array.isArray(incomingList)) return;
          incomingList.forEach(function (it) {
            var text = (it && typeof it.text === "string") ? it.text
                     : (typeof it === "string") ? it : null;
            if (!text) return;
            var jid = (it && jobMap[it.job]) || null;
            var r = mergeItem(target, text, jid, ctx);
            if (r === "added") added++;
            if (r === "updated") filled++;
            var ph = it && typeof it === "object" ? cleanPhotoIds(it.photos) : null;
            if (ph && ctx.last) {
              var have = ctx.last.photos || [];
              var more = ph.filter(function (id) { return have.indexOf(id) === -1; });
              if (more.length) {
                ctx.last.photos = have.concat(more).slice(0, PHOTOS_PER_ENTRY);
                if (r === "dup") pics++;
              }
            }
            var days = target === recurring && it ? cleanDays(it.days) : null;
            if (days) fillDays(text, jid, days);
          });
        }
        mergeAll(incoming._wishlist, wishlist);
        mergeAll(incoming._recurring, recurring);
        Object.keys(incoming).forEach(function (day) {
          if (!isRealDay(day) || !Array.isArray(incoming[day])) return;
          if (!data[day]) data[day] = [];
          mergeAll(incoming[day], data[day]);
        });
        save();
        saveJobs();
        saveWishlist();
        saveRecurring();
        render();
        var photoNote = "";
        var stored = storeImportedPhotos(incoming._photos);
        if (stored.count) photoNote = " · " + plural(stored.count, "photo", "photos");
        if (added === 0 && filled === 0 && pics === 0 && !stored.count) {
          toast("Nothing new — everything in that backup is already here");
        } else {
          toast("Imported " + added + " item" + (added === 1 ? "" : "s") +
            (filled ? " · " + filled + " given their job" : "") + photoNote,
            function () { restoreState(before); toast("Import undone"); }, 15000);
        }
        stored.done.then(function (failed) {
          if (failed) toast(plural(failed, "photo", "photos") + " in that backup couldn't be stored — the browser may be out of space", null, 8000);
          render(); // photos that were missing can show now
        });
      } catch (e) {
        toast("Import failed — not a valid Docket backup file");
      }
    };
    reader.readAsText(file);
  }

  // ---------- wiring ----------
  makeDropTarget($("logPanel"), function () { return currentDate; });
  makeJobDropTarget($("jobView"), function () { return currentJob; });
  registerJobBox("main", $("newJob"), $("jobWrap"), $("jobClear"), {
    empty: "Job — entries you add go against it, and it stays set so you can log several in a row. Shortcut: J",
    set: "New entries go against"
  }, function () { $("newItem").focus(); });
  $("newJob").addEventListener("change", function () { if (view === "day") renderPhrases(); }); // that job's phrases come first
  registerJobBox("w", $("wishJob"), $("wishJobWrap"), $("wishJobClear"), {
    empty: "Job for new wishlist items (optional) — it stays set for the next one",
    set: "New wishlist items go against"
  }, function () { $(QUEUE.w.input).focus(); });
  registerJobBox("r", $("recJob"), $("recJobWrap"), $("recJobClear"), {
    empty: "Job for new recurring tasks (optional) — it stays set for the next one",
    set: "New recurring tasks go against"
  }, function () { $(QUEUE.r.input).focus(); });
  // Enter in a list's job box adds what's typed, or moves on to typing it.
  ["w", "r"].forEach(function (kind) {
    var input = $(QUEUE[kind].input);
    $(kind === "w" ? "addWishBtn" : "addRecBtn").addEventListener("click", function () { addQueueItem(kind); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") addQueueItem(kind);
    });
    jobBoxes[kind].input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        if (input.value.trim() !== "") addQueueItem(kind); else input.focus();
      }
      if (e.key === "Escape") setJobInput(jobBoxes[kind], "");
    });
  });
  $("addBtn").addEventListener("click", addItem);
  $("newJob").addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      // with words already typed, Enter adds them; otherwise move on to typing
      if ($("newItem").value.trim() !== "") addItem(); else $("newItem").focus();
    }
    // Esc clears a set job; pressed again (or on an empty box) it leaves the box
    if (e.key === "Escape") { if (this.value) setJobBox(""); else this.blur(); }
  });
  $("addJobBtn").addEventListener("click", addJobFromSide);
  $("newJobSide").addEventListener("keydown", function (e) {
    if (e.key === "Enter") addJobFromSide();
  });
  $("logJobBtn").addEventListener("click", function () {
    var j = jobById(currentJob);
    if (j) setJobBox(j.text);
    focusNewItem();
  });
  $("newItem").addEventListener("keydown", function (e) {
    if (e.key === "Enter") addItem();
    if (e.key === "Escape") this.blur(); // hands the keyboard back to the shortcuts
  });
  $("datePick").addEventListener("change", function () {
    if (this.value) { currentDate = this.value; editingId = null; render(); }
  });
  $("navDate").addEventListener("click", function () {
    var input = $("datePick");
    // showPicker throws if the browser won't open it here; fall back to a click
    if (input.showPicker) { try { input.showPicker(); return; } catch (e) { /* fall through */ } }
    input.click();
  });
  function shiftForView(dir) {
    if (view === "job" || view === "tag") return; // a job or tag isn't a stretch of dates
    if (view === "week") currentDate = shiftDay(currentDate, 7 * dir);
    else if (view === "month") currentDate = shiftMonth(currentDate, dir);
    else currentDate = shiftDay(currentDate, dir);
    editingId = null;
    render();
  }
  $("prevDay").addEventListener("click", function () { shiftForView(-1); });
  $("nextDay").addEventListener("click", function () { shiftForView(1); });
  function goToday() {
    currentDate = todayISO();
    editingId = null;
    if (view === "job" || view === "tag") setView("day"); else render();
  }
  $("todayBtn").addEventListener("click", goToday);
  // the week and month totals are doors into those views
  $("statWeekBtn").addEventListener("click", function () { setView("week"); });
  $("statMonthBtn").addEventListener("click", function () { setView("month"); });
  var tabBtns = document.querySelectorAll("#viewTabs button");
  for (var t = 0; t < tabBtns.length; t++) {
    tabBtns[t].addEventListener("click", function () { setView(this.dataset.view); });
  }
  function focusNewItem() {
    if (view !== "day") setView("day");
    $("newItem").focus();
    $("newItem").scrollIntoView({ block: "center", behavior: "smooth" });
  }
  $("fab").addEventListener("click", focusNewItem);
  // the floating + only matters when the entry box is out of sight; while
  // the box is showing it would just cover the list
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (seen) {
      $("fab").classList.toggle("away", view === "day" && seen[0].isIntersecting);
    }).observe($("newItem"));
  }
  function copyView(withHeading) {
    var noun = view === "week" ? "week" : view === "month" ? "month" : view === "job" ? "job" : view === "tag" ? "tag" : "day";
    var empty = "Nothing to copy — this " + noun + " has no entries";
    if (withHeading) {
      copyText(viewAsText(true), noun.charAt(0).toUpperCase() + noun.slice(1) + " copied to clipboard", empty);
    } else {
      copyText(viewAsText(false), "Entries copied to clipboard", empty);
    }
  }
  $("copyDay").addEventListener("click", function () { copyView(true); });
  $("copyPlain").addEventListener("click", function () { copyView(false); });
  $("clearDay").addEventListener("click", function () {
    var day = currentDate;
    var gone = data[day] || [];
    if (gone.length === 0) { toast("Day is already empty"); return; }
    delete data[day];
    editingId = null;
    save();
    render();
    toast("Cleared " + gone.length + " entr" + (gone.length === 1 ? "y" : "ies"), function () {
      data[day] = gone;
      save();
      render();
    });
  });
  $("csvExportBtn").addEventListener("click", exportCSV);
  $("csvImportBtn").addEventListener("click", function () { $("csvFile").click(); });
  $("csvFile").addEventListener("change", function () {
    if (this.files && this.files[0]) importCSV(this.files[0]);
    this.value = "";
  });
  $("exportBtn").addEventListener("click", exportData);
  $("autoOnBtn").addEventListener("click", chooseAutoFolder);
  $("autoChangeBtn").addEventListener("click", chooseAutoFolder);
  $("autoResumeBtn").addEventListener("click", resumeAutoBackup);
  $("autoOffBtn").addEventListener("click", stopAutoBackup);
  // leaving the page: write a pending change now rather than lose it
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && auto.timer) writeAutoBackup();
  });
  $("importBtn").addEventListener("click", function () { $("importFile").click(); });
  // Pick a backup — and, to restore an auto-backup folder, the files in
  // its photos folder too. Photos are taken in first, then the backup.
  $("importFile").addEventListener("change", function () {
    var files = Array.prototype.slice.call(this.files || []);
    this.value = "";
    var json = files.find(function (f) { return !isImageFile(f); });
    var images = files.filter(isImageFile);
    if (!images.length) { if (json) importData(json); return; }
    importPhotoFiles(images).then(function (r) {
      if (json) importData(json);
      else toast(r.stored ? plural(r.stored, "photo", "photos") + " restored" + (r.skipped ? " · " + r.skipped + " skipped (not named like a Docket photo)" : "")
        : "No photos restored — pick the files from a Docket photos folder");
      render();
    });
  });

  // ---------- printable reports ----------
  // Print / PDF (or Ctrl+P) prints a report of whatever is open — the day,
  // week, month or job — instead of the screen. It's built in #printReport
  // from text nodes only, and the print stylesheet dresses it like the app:
  // the light palette, the Docket mark, stat tiles and each job's colour.
  // Given a spec from the Reports dialog ({ from, to, job }) it prints that
  // stretch instead: any dates, for every job, one job, or entries with none.
  var REPORT_KIND = { day: "Daily log", week: "Weekly report", month: "Monthly report", job: "Job report", tag: "Tag report", range: "Report" };
  var PRINT_STYLE_KEY = "track.printstyle.v1";
  function printStyle() { return readStore(PRINT_STYLE_KEY) === "paper" ? "paper" : "glass"; }
  function buildReport(spec) {
    if (!spec && view === "tag") {
      var ts = tagStats()[currentTag];
      if (!ts) return 0;
      spec = { from: ts.first, to: ts.last, job: "", tag: currentTag, kind: "tag" };
    }
    var out = $("printReport");
    out.innerHTML = "";
    out.className = "printreport" + (printStyle() === "paper" ? " paper" : "");
    out.style.removeProperty("--job");
    var kind = spec ? spec.kind || "range" : view; // a spec is its own kind of report
    var tag = spec && spec.tag ? spec.tag : null;
    var noJobOnly = !!spec && spec.job === "none";
    var job = spec ? (noJobOnly ? null : jobById(spec.job)) : kind === "job" ? jobById(currentJob) : null;
    if (kind === "job" && !job) return 0;
    if (job) { out.classList.add("is-job"); tintJob(out, job.id); } // the job's colour runs through its report
    function el(tag, cls, text) {
      var e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    }
    function shortDate(iso) {
      var dd = dateObj(iso);
      return dd.getDate() + " " + MON[dd.getMonth()] + " " + dd.getFullYear();
    }
    // The report prints edge to edge (the backdrop reaches the paper's edge),
    // so the page itself has no margins. A table's header and footer repeat
    // on every printed page: empty ones here are each page's top and bottom
    // margin, and the whole report sits in the one cell between them.
    var frame = el("table", "rp-frame");
    frame.setAttribute("role", "presentation");
    frame.appendChild(el("thead")).appendChild(el("tr")).appendChild(el("td", "rp-margin"));
    frame.appendChild(el("tfoot")).appendChild(el("tr")).appendChild(el("td", "rp-margin"));
    var page = frame.appendChild(el("tbody")).appendChild(el("tr")).appendChild(el("td"));
    out.appendChild(frame);
    out = page;
    function entriesOn(d) {
      return (data[d] || []).filter(function (it) {
        return (noJobOnly ? !jobById(it.job) : !job || it.job === job.id) && (!tag || hasTag(it, tag));
      });
    }
    var days = spec ? daysBetween(spec.from, spec.to)
      : job ? ((jobStats()[job.id] || { days: [] }).days.slice().sort()) : viewDays();
    var worked = days.filter(function (d) { return entriesOn(d).length > 0; });
    var n = worked.reduce(function (sum, d) { return sum + entriesOn(d).length; }, 0);

    // heading: the Docket mark, what this is, and what it covers
    var head = el("header", "rp-head");
    var brand = el("div", "rp-brand");
    var mark = el("span", "rp-glyph");
    var svg = $("brandGlyph").cloneNode(true); // the app's own mark (fixed markup)
    svg.removeAttribute("id");
    mark.appendChild(svg);
    brand.appendChild(mark);
    brand.appendChild(el("span", "rp-name", "Docket"));
    head.appendChild(brand);
    head.appendChild(el("span", "rp-kind", REPORT_KIND[kind]));
    out.appendChild(head);

    var title = el("h1", "rp-title");
    if (job) title.appendChild(el("span", "rp-dot"));
    title.appendChild(document.createTextNode(job ? job.text + (tag ? " · #" + tag : "")
      : tag ? "#" + tag
      : spec ? rangeLabel(spec.from, spec.to)
      : kind === "week" ? weekLabel(currentDate)
      : kind === "month" ? monthLabel(currentDate) : prettyDate(currentDate)));
    out.appendChild(title);
    var sub = spec ? (job || tag ? rangeLabel(spec.from, spec.to) + (noJobOnly ? " · Entries with no job" : "") : noJobOnly ? "Entries with no job" : "")
      : job ? (worked.length ? (worked[0] === worked[worked.length - 1] ? prettyDate(worked[0])
        : prettyDate(worked[0]) + " – " + prettyDate(worked[worked.length - 1])) : "Nothing logged yet") : "";
    if (sub) out.appendChild(el("p", "rp-sub", sub));

    // stat tiles, like the app's
    var stats = el("div", "rp-stats");
    function tile(value, label) {
      var t = el("div", "rp-stat");
      t.appendChild(el("span", "rp-sn", String(value)));
      t.appendChild(el("span", "rp-sl", label));
      stats.appendChild(t);
    }
    tile(n, n === 1 ? "Entry" : "Entries");
    if (kind !== "day") tile(worked.length, worked.length === 1 ? "Day worked" : "Days worked");
    var perJob = {}, noJob = 0;
    worked.forEach(function (d) {
      entriesOn(d).forEach(function (it) {
        if (jobById(it.job)) perJob[it.job] = (perJob[it.job] || 0) + 1; else noJob++;
      });
    });
    var jobIds = Object.keys(perJob).sort(function (a, b) { return perJob[b] - perJob[a] || jobById(a).text.localeCompare(jobById(b).text); });
    if (job) {
      var last = worked[worked.length - 1];
      tile(last ? dateObj(last).getDate() + " " + MON[dateObj(last).getMonth()] : "—", "Last logged");
    } else {
      tile(jobIds.length, jobIds.length === 1 ? "Job" : "Jobs");
    }
    out.appendChild(stats);

    // how the work split between jobs
    if (!job && jobIds.length) {
      var split = el("section", "rp-split");
      split.appendChild(el("h2", "rp-h", "By job"));
      var rows = jobIds.map(function (id) { return [id, jobById(id).text, perJob[id]]; });
      if (noJob) rows.push([null, "No job", noJob]);
      rows.forEach(function (r) {
        var row = el("div", "rp-srow");
        if (r[0]) tintJob(row, r[0]); else row.classList.add("none");
        row.appendChild(el("span", "rp-dot"));
        row.appendChild(el("span", "rp-sname", r[1]));
        var track = el("span", "rp-track");
        var fill = el("span", "rp-fill");
        fill.style.width = Math.max(3, Math.round(100 * r[2] / n)) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "rp-scount", String(r[2])));
        split.appendChild(row);
      });
      out.appendChild(split);
    }

    // every day with work, as a card with its date chip
    if (!worked.length) out.appendChild(el("p", "rp-empty", spec ? "Nothing logged in this period." : job ? "Nothing logged against this job yet." : "Nothing logged."));
    worked.forEach(function (d) {
      var dd = dateObj(d), list = entriesOn(d);
      var card = el("section", "rp-day");
      var chip = el("div", "rp-chip");
      chip.appendChild(el("span", "rp-cm", MON[dd.getMonth()]));
      chip.appendChild(el("span", "rp-cd", String(dd.getDate())));
      card.appendChild(chip);
      var body = el("div", "rp-dbody");
      var h = el("h2", "rp-dh");
      h.appendChild(el("span", "rp-dw", LONGDOW[dd.getDay()]));
      h.appendChild(el("span", "rp-dsub", shortDate(d)));
      h.appendChild(el("span", "rp-n", String(list.length)));
      body.appendChild(h);
      var ol = el("ol", "rp-list");
      list.forEach(function (it) {
        var li = el("li");
        var j = jobById(it.job);
        if (j) { tintJob(li, j.id); li.classList.add("has-job"); }
        li.appendChild(el("span", "rp-t", it.text));
        if (it.photos) li.appendChild(el("span", "rp-ph", plural(it.photos.length, "photo", "photos")));
        if (j && !job) li.appendChild(el("span", "rp-pill", j.text));
        ol.appendChild(li);
      });
      body.appendChild(ol);
      card.appendChild(body);
      out.appendChild(card);
    });

    // a job report ends with what's still to do on it
    var todo = job ? wishlist.filter(function (it) { return it.job === job.id; }) : [];
    if (todo.length) {
      var t = el("section", "rp-todo");
      t.appendChild(el("h2", "rp-h", "Still to do"));
      var ul = el("ul");
      todo.forEach(function (it) { ul.appendChild(el("li", null, it.text)); });
      t.appendChild(ul);
      out.appendChild(t);
    }
    out.appendChild(el("footer", "rp-foot", "Printed " + prettyDate(todayISO()) + " · Docket"));
    return n;
  }
  // Ctrl+P (or the browser's own Print) prints the open view's report too.
  var printSpec = null; // the Reports dialog's choice, while it is being printed
  function preparePrint() {
    // printing with Docket at a glance open prints the overview's pages
    if ($("overviewOverlay").classList.contains("open")) {
      prepareOverviewPrint();
      return;
    }
    buildReport(printSpec);
    document.body.classList.add("print-report");
    document.body.classList.toggle("print-paper", printStyle() === "paper");
  }
  window.addEventListener("beforeprint", preparePrint);
  window.addEventListener("afterprint", function () {
    document.body.classList.remove("print-report", "print-paper", "print-overview");
    printSpec = null;
  });
  $("printBtn").addEventListener("click", function () {
    if (buildReport() === 0 && !(view === "job" && wishlist.some(function (it) { return it.job === currentJob; }))) {
      var noun = view;
      toast("Nothing to print — this " + noun + " has no entries");
      return;
    }
    preparePrint();
    window.print();
  });

  // ---------- reports ----------
  // For whoever does the paperwork: pull any stretch of the log — every job,
  // one job, or entries with none — and print it, copy it, or open it in
  // Excel. Nothing here changes the log.
  var reportOpener = null;
  var reportPick = { period: "thismonth", job: "", tag: "" };
  /** The days with entries from `from` to `to` inclusive, oldest first. */
  function daysBetween(from, to) {
    return Object.keys(data).filter(function (d) { return d >= from && d <= to && data[d].length > 0; }).sort();
  }
  /** "1 – 31 Oct 2026", "28 Oct – 3 Nov 2026", "20 Dec 2025 – 4 Jan 2026"; one day reads in full. */
  function rangeLabel(from, to) {
    if (from === to) return prettyDate(from);
    var a = dateObj(from), b = dateObj(to);
    var sameYear = a.getFullYear() === b.getFullYear(), sameMonth = sameYear && a.getMonth() === b.getMonth();
    return a.getDate() + (sameMonth ? "" : " " + MON[a.getMonth()]) + (sameYear ? "" : " " + a.getFullYear()) +
      " – " + b.getDate() + " " + MON[b.getMonth()] + " " + b.getFullYear();
  }
  function periodRange(period) {
    var t = todayISO(), d = dateObj(t), y = d.getFullYear(), m = d.getMonth();
    switch (period) {
      case "today": return [t, t];
      case "thisweek": return [weekStart(t), shiftDay(weekStart(t), 6)];
      case "lastweek": return [shiftDay(weekStart(t), -7), shiftDay(weekStart(t), -1)];
      case "lastmonth": return [isoOf(new Date(y, m - 1, 1)), isoOf(new Date(y, m, 0))];
      case "thisyear": return [isoOf(new Date(y, 0, 1)), isoOf(new Date(y, 11, 31))];
      case "all":
        var all = Object.keys(data).sort();
        return all.length ? [all[0], all[all.length - 1]] : [t, t];
      default: return [isoOf(new Date(y, m, 1)), isoOf(new Date(y, m + 1, 0))]; // this month
    }
  }
  /** What the dialog currently asks for, or null while a date is missing. */
  function reportSpec() {
    var from = $("repFrom").value, to = $("repTo").value;
    if (!isRealDay(from) || !isRealDay(to)) return null;
    if (from > to) { var swap = from; from = to; to = swap; }
    return { from: from, to: to, job: $("repJob").value, tag: $("repTag").value };
  }
  function reportEntries(spec) {
    var rows = [];
    daysBetween(spec.from, spec.to).forEach(function (d) {
      data[d].forEach(function (it) {
        var has = !!jobById(it.job);
        if ((spec.job === "none" ? !has : !spec.job || it.job === spec.job) && (!spec.tag || hasTag(it, spec.tag))) rows.push({ day: d, it: it });
      });
    });
    return rows;
  }
  function reportJobName(spec) {
    var name = spec.job === "none" ? "No job" : spec.job ? jobById(spec.job).text : "";
    if (spec.tag) name = (name ? name + " · " : "") + "#" + spec.tag;
    return name;
  }
  function syncReport() {
    var spec = reportSpec();
    var rows = spec ? reportEntries(spec) : [];
    var days = {}, perJob = {};
    rows.forEach(function (r) { days[r.day] = 1; if (jobById(r.it.job)) perJob[r.it.job] = 1; });
    var sum = $("repSum");
    sum.classList.toggle("none", rows.length === 0);
    if (!spec) sum.textContent = "Choose a From and a To date.";
    else if (!rows.length) sum.textContent = "Nothing logged in this period" + (spec.job || spec.tag ? " for this choice of job and tag." : ".");
    else {
      sum.textContent = plural(rows.length, "entry", "entries") + " across " + plural(Object.keys(days).length, "day", "days") +
        (spec.job ? "" : " · " + plural(Object.keys(perJob).length, "job", "jobs")) + " · " + rangeLabel(spec.from, spec.to);
    }
    ["repCopy", "repCsv", "repPrint"].forEach(function (id) { $(id).disabled = rows.length === 0; });
  }
  function setReportPeriod(period) {
    reportPick.period = period;
    $("repPeriod").value = period;
    if (period !== "custom") {
      var r = periodRange(period);
      $("repFrom").value = r[0];
      $("repTo").value = r[1];
    }
    syncReport();
  }
  function openReport() {
    reportOpener = document.activeElement;
    var sel = $("repJob");
    sel.innerHTML = "";
    function opt(value, text) {
      var o = document.createElement("option");
      o.value = value;
      o.textContent = text;
      sel.appendChild(o);
    }
    opt("", "All jobs");
    jobs.slice().sort(function (a, b) { return (a.archived ? 1 : 0) - (b.archived ? 1 : 0) || a.text.localeCompare(b.text); })
      .forEach(function (j) { opt(j.id, j.text + (j.archived ? " (archived)" : "")); });
    opt("none", "Entries with no job");
    // tags in use, busiest first; opens on the tag being looked at
    var tsel = $("repTag");
    tsel.innerHTML = "";
    var allTags = tagsByUse();
    [["", "All tags"]].concat(allTags.map(function (t) { return [t, "#" + t]; })).forEach(function (o) {
      var op = document.createElement("option");
      op.value = o[0];
      op.textContent = o[1];
      tsel.appendChild(op);
    });
    tsel.value = view === "tag" && allTags.indexOf(currentTag) !== -1 ? currentTag
      : allTags.indexOf(reportPick.tag) !== -1 ? reportPick.tag : "";
    $("repTagRow").hidden = allTags.length === 0;
    // open on the job being looked at, if there is one
    sel.value = view === "job" && jobById(currentJob) ? currentJob : jobById(reportPick.job) || reportPick.job === "none" ? reportPick.job : "";
    $(printStyle() === "paper" ? "repPaper" : "repGlass").checked = true;
    setReportPeriod(reportPick.period === "custom" && isRealDay($("repFrom").value) && isRealDay($("repTo").value) ? "custom" : reportPick.period === "custom" ? "thismonth" : reportPick.period);
    $("reportOverlay").classList.add("open");
    $("repPeriod").focus();
  }
  function closeReport() {
    $("reportOverlay").classList.remove("open");
    var back = reportOpener && document.contains(reportOpener) && reportOpener.offsetParent !== null ? reportOpener : $("reportBtn");
    reportOpener = null;
    if (back) back.focus();
  }
  function reportAsText(spec) {
    var byDay = {}, order = [];
    reportEntries(spec).forEach(function (r) {
      if (!byDay[r.day]) { byDay[r.day] = []; order.push(r.day); }
      var j = spec.job ? "" : jobName(r.it);
      byDay[r.day].push("- " + r.it.text + (j ? " (" + j + ")" : ""));
    });
    var name = reportJobName(spec);
    return (name ? name + " — " : "") + rangeLabel(spec.from, spec.to) + "\n\n" +
      order.map(function (d) { return prettyDate(d) + "\n\n" + byDay[d].join("\n"); }).join("\n\n");
  }
  // A plain sheet for Excel: one row per entry. Unlike Export CSV (a backup
  // of everything, which can be imported again) this is just the chosen rows.
  function reportAsCSV(spec) {
    var lines = ["Date,Day,Task,Job"];
    reportEntries(spec).forEach(function (r) {
      lines.push(r.day + "," + LONGDOW[dateObj(r.day).getDay()] + "," + csvQuote(csvSafe(r.it.text)) + "," + csvQuote(csvSafe(jobName(r.it))));
    });
    return "\uFEFF" + lines.join("\r\n"); // BOM so Excel opens it as UTF-8
  }
  $("reportBtn").addEventListener("click", openReport);
  $("reportClose").addEventListener("click", closeReport);
  $("reportOverlay").addEventListener("click", function (e) { if (e.target === this) closeReport(); });
  $("repPeriod").addEventListener("change", function () { setReportPeriod(this.value); });
  ["repFrom", "repTo"].forEach(function (id) {
    $(id).addEventListener("change", function () { setReportPeriod("custom"); });
  });
  $("repJob").addEventListener("change", function () { reportPick.job = this.value; syncReport(); });
  $("repTag").addEventListener("change", function () { reportPick.tag = this.value; syncReport(); });
  ["repGlass", "repPaper"].forEach(function (id) {
    $(id).addEventListener("change", function () { setPref(PRINT_STYLE_KEY, $("repPaper").checked ? "paper" : null); });
  });
  $("repCopy").addEventListener("click", function () {
    var spec = reportSpec();
    if (!spec) return;
    copyText(reportAsText(spec), "Report copied to clipboard");
    closeReport();
  });
  $("repCsv").addEventListener("click", function () {
    var spec = reportSpec();
    if (!spec) return;
    downloadFile("docket-report-" + spec.from + (spec.to === spec.from ? "" : "-to-" + spec.to) + ".csv", reportAsCSV(spec), "text/csv");
    toast("Report saved — it opens in Excel");
    closeReport();
  });
  $("repPrint").addEventListener("click", function () {
    var spec = reportSpec();
    if (!spec) return;
    closeReport();
    printSpec = spec;
    preparePrint();
    window.print();
  });

  // ---------- Docket at a glance ----------
  // A few designed pages: every feature, and the roadmap. Download PDF saves
  // the ready-made PDF the server ships beside the page
  // (src/overview/Docket-Overview.pdf, printed from these same pages by
  // `npm run overview`). Opened as a file, or offline before it was ever
  // fetched, there's nothing to download — so the pages are printed instead,
  // and the print dialog's Save as PDF makes the same file.
  var OVERVIEW_FILE = "Docket-Overview.pdf";
  var overviewOpener = null;
  function openOverview() {
    overviewOpener = document.activeElement;
    $("overviewOverlay").classList.add("open");
    $("ovDownload").focus();
  }
  function closeOverview() {
    $("overviewOverlay").classList.remove("open");
    var back = overviewOpener && document.contains(overviewOpener) && overviewOpener.offsetParent !== null ? overviewOpener : $("overviewBtn");
    overviewOpener = null;
    if (back) back.focus();
  }
  // Each page must fit its A4 sheet whatever fonts this computer has: lay
  // the pages out at A4 size, and zoom down the contents of any page that
  // runs over (styles.css, "A4 pages"). Measured synchronously, so the A4
  // layout is never painted.
  function fitOverviewPages() {
    var ov = $("overview");
    ov.classList.add("ov-measure");
    [].forEach.call(ov.querySelectorAll(".ov-page"), function (p) {
      p.style.removeProperty("--fit");
      var cs = getComputedStyle(p);
      var pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      var fit = 1;
      for (var i = 0; i < 4 && p.scrollHeight > p.clientHeight + 1; i++) {
        fit *= 0.99 * (p.clientHeight - pad) / (p.scrollHeight - pad);
        p.style.setProperty("--fit", fit.toFixed(3));
      }
    });
    ov.classList.remove("ov-measure");
  }
  function prepareOverviewPrint() {
    fitOverviewPages();
    document.body.classList.add("print-overview");
  }
  function printOverview() {
    toast("Choose “Save as PDF” as the printer to keep a copy");
    prepareOverviewPrint();
    window.print();
  }
  function downloadOverview() {
    if (location.protocol !== "http:" && location.protocol !== "https:") { printOverview(); return; }
    var btn = $("ovDownload");
    btn.disabled = true;
    fetch(OVERVIEW_FILE).then(function (res) {
      if (!res.ok || (res.headers.get("Content-Type") || "").indexOf("pdf") === -1) throw new Error("no overview PDF");
      return res.blob();
    }).then(function (blob) {
      downloadFile(OVERVIEW_FILE, blob, "application/pdf");
      toast("Docket at a glance downloaded");
    }).catch(function () {
      printOverview();
    }).then(function () {
      btn.disabled = false;
    });
  }
  $("overviewBtn").addEventListener("click", openOverview);
  $("helpOverview").addEventListener("click", function () {
    closeHelp();
    openOverview();
  });
  $("ovClose").addEventListener("click", closeOverview);
  $("ovDownload").addEventListener("click", downloadOverview);
  $("overviewOverlay").addEventListener("click", function (e) { if (e.target === this) closeOverview(); });

  // ---------- clear data ----------
  // Wipes the chosen stores so a backup can be re-imported onto a clean
  // slate. A snapshot backs the Undo, since this is the one big-red-button.
  var clearOpener = null;
  var CLEAR_OPTS = [
    { box: "clrLog", key: "log" },
    { box: "clrJobs", key: "jobs" },
    { box: "clrWish", key: "wish" },
    { box: "clrRec", key: "rec" }
  ];
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function entryTotals() {
    var n = 0, days = 0;
    Object.keys(data).forEach(function (d) {
      var c = (data[d] || []).length;
      n += c;
      if (c) days++;
    });
    return { n: n, days: days };
  }
  function clearPicks() {
    var picks = {};
    CLEAR_OPTS.forEach(function (o) { picks[o.key] = $(o.box).checked; });
    return picks;
  }
  function syncClearDialog() {
    var t = entryTotals();
    var counts = { log: t.n, jobs: jobs.length, wish: wishlist.length, rec: recurring.length };
    $("clrLogN").textContent = t.n ? plural(t.n, "entry", "entries") + " over " + plural(t.days, "day", "days") : "empty";
    $("clrJobsN").textContent = jobs.length ? plural(jobs.length, "job", "jobs") : "empty";
    $("clrWishN").textContent = wishlist.length ? plural(wishlist.length, "item", "items") : "empty";
    $("clrRecN").textContent = recurring.length ? plural(recurring.length, "task", "tasks") : "empty";
    var p = clearPicks();
    var anything = CLEAR_OPTS.some(function (o) { return p[o.key] && counts[o.key] > 0; });
    $("clearGo").disabled = !anything;
    var all = CLEAR_OPTS.every(function (o) { return p[o.key]; });
    $("clearGo").textContent = all ? "Clear everything" : "Clear selected";
    var keptWithJobs = (!p.log && t.n) || (!p.wish && wishlist.length) || (!p.rec && recurring.length);
    $("clearWarn").textContent = p.jobs && jobs.length && keptWithJobs
      ? "Anything you keep will lose its job — the items themselves stay."
      : (!anything ? "Nothing to clear with that selection." : "");
  }
  function openClear() {
    clearOpener = document.activeElement;
    CLEAR_OPTS.forEach(function (o) { $(o.box).checked = true; });
    var b = $("clearBackup");
    b.classList.remove("done");
    b.lastChild.textContent = "Export JSON";
    syncClearDialog();
    $("clearOverlay").classList.add("open");
    $("clearCancel").focus();
  }
  function closeClear() {
    $("clearOverlay").classList.remove("open");
    var back = clearOpener && document.contains(clearOpener) && clearOpener.offsetParent !== null
      ? clearOpener : $("clearAllBtn");
    clearOpener = null;
    if (back) back.focus();
  }
  function clearData(p) {
    var snap = snapshotState();
    var gone = [];
    var t = entryTotals();
    if (p.log && t.n) { data = {}; gone.push(plural(t.n, "entry", "entries")); }
    if (p.jobs && jobs.length) {
      gone.push(plural(jobs.length, "job", "jobs"));
      jobs = [];
      Object.keys(data).forEach(function (d) {
        (data[d] || []).forEach(function (it) { delete it.job; });
      });
      wishlist.forEach(function (it) { delete it.job; });
      recurring.forEach(function (it) { delete it.job; });
      Object.keys(jobBoxes).forEach(function (k) { setJobInput(jobBoxes[k], ""); });
    }
    if (p.wish && wishlist.length) { gone.push(plural(wishlist.length, "wishlist item", "wishlist items")); wishlist = []; }
    if (p.rec && recurring.length) { gone.push(plural(recurring.length, "recurring task", "recurring tasks")); recurring = []; }
    if (gone.length === 0) return;
    editingId = null;
    renamingJob = null;
    queueEdit = null;
    save();
    saveJobs();
    saveWishlist();
    saveRecurring();
    render();
    toast("Cleared " + gone.join(", "), function () {
      restoreState(snap);
      toast("Restored — everything is back");
    }, 15000);
  }
  $("clearAllBtn").addEventListener("click", openClear);
  $("clearClose").addEventListener("click", closeClear);
  $("clearCancel").addEventListener("click", closeClear);
  $("clearOverlay").addEventListener("click", function (e) {
    if (e.target === this) closeClear();
  });
  CLEAR_OPTS.forEach(function (o) { $(o.box).addEventListener("change", syncClearDialog); });
  $("clearBackup").addEventListener("click", function () {
    exportData();
    this.classList.add("done");
    this.lastChild.textContent = "Backup saved ✓";
  });
  $("clearGo").addEventListener("click", function () {
    var p = clearPicks();
    closeClear();
    clearData(p);
  });

  // ---------- search ----------
  // One box that finds anything: jobs, every logged entry, and the wishlist
  // and recurring lists. Every word typed must match somewhere in the
  // item's text, its job or its date ("smith oct" works). Jobs list first,
  // then the log newest first, then the lists.
  var SEARCH_LIMIT = 60;
  var searchOpener = null;
  var searchHits = [];
  var searchActive = 0;

  // Built once per change to the data (dataVersion), not per keystroke.
  var searchIndex = { version: -1, items: [] };
  function searchCorpus() {
    if (searchIndex.version === dataVersion) return searchIndex.items;
    var out = [];
    jobs.forEach(function (j) {
      out.push({ kind: "job", id: j.id, text: j.text, job: j.id, archived: !!j.archived, hay: j.text + (j.archived ? " archived" : "") });
    });
    Object.keys(data).sort().reverse().forEach(function (d) {
      var label = prettyDate(d);
      (data[d] || []).forEach(function (it) {
        out.push({ kind: "entry", id: it.id, day: d, text: it.text, job: it.job, hay: it.text + " " + jobName(it) + " " + label + " " + d });
      });
    });
    [["w", wishlist, "Wishlist"], ["r", recurring, "Recurring"]].forEach(function (q) {
      q[1].forEach(function (it) {
        out.push({ kind: q[0], id: it.id, text: it.text, job: it.job, hay: it.text + " " + jobName(it) + " " + q[2] });
      });
    });
    out.forEach(function (h) { h.hay = h.hay.toLowerCase(); });
    searchIndex = { version: dataVersion, items: out };
    return out;
  }

  function searchWords(q) {
    return q.toLowerCase().split(/\s+/).filter(function (w) { return w !== ""; });
  }

  // Text with every matched word wrapped in <mark>, built from text nodes so
  // nothing typed into an entry can ever be read as HTML.
  function highlighted(text, words) {
    var frag = document.createDocumentFragment();
    if (!words.length) { frag.appendChild(document.createTextNode(text)); return frag; }
    var lower = text.toLowerCase();
    var marks = [];
    words.forEach(function (w) {
      var from = 0, at;
      while ((at = lower.indexOf(w, from)) !== -1) { marks.push([at, at + w.length]); from = at + w.length; }
    });
    marks.sort(function (a, b) { return a[0] - b[0]; });
    var pos = 0;
    marks.forEach(function (m) {
      if (m[0] < pos) return; // overlapping match already covered
      if (m[0] > pos) frag.appendChild(document.createTextNode(text.slice(pos, m[0])));
      var mk = document.createElement("mark");
      mk.textContent = text.slice(m[0], m[1]);
      frag.appendChild(mk);
      pos = m[1];
    });
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    return frag;
  }

  function runSearch() {
    var q = $("searchInput").value;
    var words = searchWords(q);
    var corpus = searchCorpus();
    var total;
    if (words.length === 0) {
      // nothing typed yet: the most recent entries, as a starting point
      searchHits = corpus.filter(function (h) { return h.kind === "entry"; }).slice(0, 8);
      total = searchHits.length;
      $("searchSum").textContent = searchHits.length ? "Recent entries — type to search everything" : "Nothing logged yet — type to search jobs and lists";
    } else {
      var all = corpus.filter(function (h) {
        return words.every(function (w) { return h.hay.indexOf(w) !== -1; });
      });
      total = all.length;
      searchHits = all.slice(0, SEARCH_LIMIT);
      $("searchSum").textContent = total === 0 ? "No matches for “" + q.trim() + "”"
        : total + (total === 1 ? " match" : " matches") + (total > SEARCH_LIMIT ? " — showing the first " + SEARCH_LIMIT : "");
    }
    searchActive = 0;
    var ul = $("searchResults");
    ul.innerHTML = "";
    searchHits.forEach(function (h, i) {
      var li = document.createElement("li");
      li.id = "sr-" + i;
      li.setAttribute("role", "option");
      li.className = "sr";
      tintJob(li, h.job);
      var where = document.createElement("span");
      where.className = "where";
      if (h.kind === "entry") {
        var dd = dateObj(h.day);
        where.textContent = DOW[dd.getDay()] + " " + dd.getDate() + " " + MON[dd.getMonth()] + " " + dd.getFullYear();
      } else {
        where.textContent = h.kind === "job" ? (h.archived ? "Archived job" : "Job") : h.kind === "w" ? "Wishlist" : "Recurring";
        where.classList.add("kind");
      }
      var what = document.createElement("span");
      what.className = "what";
      what.appendChild(highlighted(h.text, words));
      li.appendChild(where);
      li.appendChild(what);
      if (h.kind !== "job") {
        // a plain tag here: the whole row is the control, so no button inside it
        var pill = jobPill({ job: h.job });
        if (pill) {
          var tag = document.createElement("span");
          tag.className = pill.className;
          tag.style.cssText = pill.style.cssText;
          while (pill.firstChild) tag.appendChild(pill.firstChild);
          li.appendChild(tag);
        }
      }
      li.addEventListener("mousemove", function () { if (searchActive !== i) setSearchActive(i); });
      li.addEventListener("click", function () { openHit(h); });
      ul.appendChild(li);
    });
    setSearchActive(0);
  }

  function setSearchActive(i) {
    var items = $("searchResults").children;
    if (!items.length) { $("searchInput").removeAttribute("aria-activedescendant"); return; }
    searchActive = Math.max(0, Math.min(items.length - 1, i));
    for (var k = 0; k < items.length; k++) {
      items[k].classList.toggle("active", k === searchActive);
      items[k].setAttribute("aria-selected", k === searchActive ? "true" : "false");
    }
    $("searchInput").setAttribute("aria-activedescendant", "sr-" + searchActive);
    items[searchActive].scrollIntoView({ block: "nearest" });
  }

  // Briefly light up the thing a search jumped to.
  function flash(el) {
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("flash");
    void el.offsetWidth; // restart the animation if it's already running
    el.classList.add("flash");
  }

  // Jumping to a result also moves keyboard focus there, so the next key
  // press acts on what you found (and never on the now-hidden search box).
  function openHit(h) {
    closeSearch(true);
    if (h.kind === "job") {
      openJob(h.id);
      $("navDate").focus({ preventScroll: true });
      return;
    }
    if (h.kind === "entry") {
      currentDate = h.day;
      editingId = null;
      setView("day");
      var row = $("itemList").querySelector('li[data-id="' + h.id + '"]');
      flash(row);
      var handle = row && row.querySelector(".num");
      if (handle && handle.offsetParent !== null) handle.focus({ preventScroll: true });
      else if (row) { var b = row.querySelector(".mover button:not(:disabled), .icon.edit"); if (b) b.focus({ preventScroll: true }); }
      return;
    }
    var li = $(h.kind === "w" ? "wishList" : "recList").querySelector('li[data-id="' + h.id + '"]');
    flash(li);
    var edit = li && li.querySelector(".wbtn.edit");
    if (edit) edit.focus({ preventScroll: true });
  }

  function openSearch() {
    searchOpener = document.activeElement;
    hideTip();
    $("searchOverlay").classList.add("open");
    $("searchInput").value = "";
    runSearch();
    $("searchInput").focus();
  }
  function closeSearch(jumping) {
    $("searchInput").blur(); // focus must never linger on the hidden box
    $("searchOverlay").classList.remove("open");
    var back = searchOpener;
    searchOpener = null;
    if (!jumping && back && document.contains(back) && back.offsetParent !== null) back.focus();
  }
  $("searchBtn").addEventListener("click", openSearch);
  $("searchInput").addEventListener("input", runSearch);
  $("searchInput").addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); setSearchActive(searchActive + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSearchActive(searchActive - 1); }
    else if (e.key === "Enter") { e.preventDefault(); if (searchHits[searchActive]) openHit(searchHits[searchActive]); }
    else if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
  });
  $("searchOverlay").addEventListener("keydown", trapFocus);
  $("searchOverlay").addEventListener("click", function (e) {
    if (e.target === this) closeSearch();
  });

  // ---------- help ----------
  var helpOpener = null;
  function openHelp() {
    helpOpener = document.activeElement;
    $("helpOverlay").classList.add("open");
    $("helpDone").focus();
  }
  function closeHelp() {
    $("helpOverlay").classList.remove("open");
    setPref(HELP_KEY, "1");
    // Send focus back where it came from; falling back to the entry box,
    // which only exists in Day view.
    var back = helpOpener && document.contains(helpOpener) && helpOpener.offsetParent !== null
      ? helpOpener
      : (view === "day" ? $("newItem") : $("helpBtn"));
    helpOpener = null;
    if (back) back.focus();
  }
  // aria-modal="true" is a promise to assistive tech that the rest of the
  // page is out of reach; without a trap, Tab broke that promise immediately.
  function trapFocus(e) {
    if (e.key !== "Tab") return;
    var f = this.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    var list = [];
    for (var i = 0; i < f.length; i++) {
      if (!f[i].disabled && f[i].offsetParent !== null) list.push(f[i]);
    }
    if (list.length === 0) return;
    var first = list[0], last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  $("helpOverlay").addEventListener("keydown", trapFocus);
  $("clearOverlay").addEventListener("keydown", trapFocus);
  $("reportOverlay").addEventListener("keydown", trapFocus);
  $("overviewOverlay").addEventListener("keydown", trapFocus);
  $("photoOverlay").addEventListener("keydown", trapFocus);
  $("helpBtn").addEventListener("click", openHelp);
  $("themeBtn").addEventListener("click", function () {
    setPref(APPEAR_KEY, currentTheme() === "dark" ? "light" : "dark");
    applyTheme();
    hideTip();
  });
  // following the device: keep the button's state in step when it changes
  if (systemDark) {
    var onSystemTheme = function () { if (!chosenTheme()) applyTheme(); };
    if (systemDark.addEventListener) systemDark.addEventListener("change", onSystemTheme);
    else if (systemDark.addListener) systemDark.addListener(onSystemTheme);
  }
  $("helpClose").addEventListener("click", closeHelp);
  $("helpDone").addEventListener("click", closeHelp);
  $("helpOverlay").addEventListener("click", function (e) {
    if (e.target === this) closeHelp();
  });
  // ---------- keyboard shortcuts ----------
  // Active anywhere except while typing in a field or editing text.
  document.addEventListener("keydown", function (e) {
    var helpOpen = $("helpOverlay").classList.contains("open");
    if (e.key === "Escape" && helpOpen) { closeHelp(); return; }
    if ($("clearOverlay").classList.contains("open")) {
      if (e.key === "Escape") closeClear();
      return; // no shortcuts behind an open dialog
    }
    if ($("reportOverlay").classList.contains("open")) {
      if (e.key === "Escape") closeReport();
      return;
    }
    if ($("overviewOverlay").classList.contains("open")) {
      if (e.key === "Escape") closeOverview();
      return;
    }
    if ($("photoOverlay").classList.contains("open")) {
      if (e.key === "Escape") closePhoto();
      else if (e.key === "ArrowLeft") { e.preventDefault(); stepPhoto(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); stepPhoto(1); }
      return;
    }
    if ($("searchOverlay").classList.contains("open")) return; // search handles its own keys
    var a = document.activeElement;
    var typing = a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      if (!helpOpen) openSearch();
      return;
    }
    // in a text box, Ctrl+Z is the box's own undo; elsewhere it's Docket's
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "z" || e.key === "Z") && !typing && !helpOpen) {
      if (runUndo()) e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (typing) return;
    if (helpOpen) return;
    switch (e.key) {
      case "ArrowLeft": e.preventDefault(); shiftForView(-1); break;
      case "ArrowRight": e.preventDefault(); shiftForView(1); break;
      case "t": case "T": goToday(); break;
      case "d": case "D": setView("day"); break;
      case "w": case "W": setView("week"); break;
      case "m": case "M": setView("month"); break;
      case "/": e.preventDefault(); openSearch(); break;
      case "n": case "N": e.preventDefault();
        if (view === "job") $("logJobBtn").click(); else focusNewItem();
        break;
      case "j": case "J": e.preventDefault();
        if (view !== "day") setView("day");
        $("newJob").focus();
        $("newJob").select();
        jobPicker.open($("newJob"), false);
        break;
      case "c": case "C": copyView(true); break;
      case "r": case "R": e.preventDefault(); openReport(); break;
      case "?": openHelp(); break;
    }
  });

  // ---------- hover hints ----------
  // One fixed tooltip element follows anything carrying a data-tip attribute;
  // being position:fixed, it never gets clipped by the scrolling sidebar lists.
  var tip = document.createElement("div");
  tip.id = "tip";
  document.body.appendChild(tip);
  var tipFor = null;
  function hideTip() {
    tipFor = null;
    tip.classList.remove("show");
  }
  function showTip(t) {
    if (t === tipFor) return;
    if (!t) { hideTip(); return; }
    tipFor = t;
    tip.textContent = t.dataset.tip;
    var r = t.getBoundingClientRect();
    tip.style.left = "0px";
    tip.style.top = "0px";
    tip.classList.add("show");
    var x = Math.min(Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2), window.innerWidth - tip.offsetWidth - 8);
    var y = r.top - tip.offsetHeight - 8;
    if (y < 8) y = r.bottom + 8;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  }
  document.addEventListener("mouseover", function (e) {
    showTip(e.target && e.target.closest ? e.target.closest("[data-tip]") : null);
  });
  // Keyboard parity: the guide promises a hint on everything, so focus
  // has to raise the same hint the mouse does.
  document.addEventListener("focusin", function (e) {
    var el = e.target;
    if (!el || !el.closest) return;
    // older browsers don't know :focus-visible — show the hint anyway
    try { if (!el.matches(":focus-visible")) return; } catch (err) { /* unsupported selector */ }
    showTip(el.closest("[data-tip]"));
  });
  document.addEventListener("focusout", hideTip);
  window.addEventListener("resize", markScrollable);
  document.addEventListener("mousedown", hideTip, true);
  document.addEventListener("scroll", hideTip, true);
  document.addEventListener("dragstart", hideTip, true);

  // ---------- installable app ----------
  // Served over http(s), Docket is a PWA: a manifest makes it installable and
  // a service worker lets it open offline. Opened as a file (file://) neither
  // can work, so both are wired up only when served — the standalone file
  // stays free of console errors.
  var APP_VERSION = "__APP_VERSION__";
  $("appVersion").textContent = "Docket " + APP_VERSION;
  [].forEach.call(document.querySelectorAll(".ov-ver"), function (el) { el.textContent = "v" + APP_VERSION; });
  var served = location.protocol === "https:" || location.protocol === "http:";
  if (served) {
    var mf = document.createElement("link");
    mf.rel = "manifest";
    mf.href = "manifest.webmanifest";
    document.head.appendChild(mf);
    var touch = document.querySelector('link[rel="apple-touch-icon"]');
    if (touch) touch.href = "icons/apple-touch-icon.png";
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () {
          // offline support is a bonus; the app works fine without it
        });
      });
    }
  }
  var installPrompt = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault(); // show our own button instead of the browser's mini-bar
    installPrompt = e;
    $("installBtn").hidden = false;
  });
  $("installBtn").addEventListener("click", function () {
    if (!installPrompt) return;
    installPrompt.prompt();
    installPrompt.userChoice.then(function () {
      installPrompt = null;
      $("installBtn").hidden = true;
    });
  });
  window.addEventListener("appinstalled", function () {
    installPrompt = null;
    $("installBtn").hidden = true;
    toast("Docket installed — open it from your Start menu, dock or desktop");
  });

  // ---------- unexpected errors ----------
  // A bug in one handler shouldn't fail silently and leave the screen out of
  // step. Say so (at most every 10 seconds) — everything already saved is safe.
  var lastErrorToast = 0;
  function reportError(err) {
    if (window.console) console.error(err);
    if (Date.now() - lastErrorToast < 10000) return;
    lastErrorToast = Date.now();
    toast("Something went wrong — what's saved is safe. If anything looks off, reload the page.", null, 8000);
  }
  window.addEventListener("error", function (e) { reportError(e.error || e.message); });
  window.addEventListener("unhandledrejection", function (e) { reportError(e.reason); });

  // ---------- a new day while Docket is open ----------
  // Left open past midnight, "today" would otherwise stay yesterday — and new
  // entries would land there. When the date changes, anyone who was looking
  // at today follows it; someone viewing another date is left where they are.
  var knownToday = todayISO();
  function followToday() {
    checkReminder();
    var now = todayISO();
    if (now === knownToday) return;
    if (currentDate === knownToday) { currentDate = now; editingId = null; }
    knownToday = now;
    render();
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) followToday(); });
  window.addEventListener("focus", followToday);
  setInterval(followToday, 60000);

  // ---------- other tabs ----------
  // With Docket open in two tabs, each would otherwise save its own stale
  // copy over the other's work. The browser tells every other tab when one
  // saves, so reload from storage and redraw.
  var DATA_KEYS = [STORE_KEY, WISH_KEY, REC_KEY, JOB_KEY];
  window.addEventListener("storage", function (e) {
    if (e.key === APPEAR_KEY) { applyTheme(); return; } // light/dark chosen in another tab
    if (e.key === SKIP_KEY || e.key === PHRASE_KEY || e.key === REMIND_KEY) { render(); return; } // a skip or hidden phrase in another tab shows here too
    if (e.key !== null && DATA_KEYS.indexOf(e.key) === -1) return;
    data = load();
    wishlist = loadList(WISH_KEY);
    recurring = loadList(REC_KEY, cleanRec);
    jobs = loadList(JOB_KEY, cleanJob);
    dataVersion++;   // the data changed: refresh anything cached against it
    lastUndo = null; // undo closures point at the old copies
    if (editingId && !findEntry(editingId)) editingId = null;
    if (queueEdit && !queueList(queueEdit.kind).some(function (it) { return it.id === queueEdit.id; })) queueEdit = null;
    render();
  });

  render();
  renderAutoBackup();
  loadAutoBackup();
  checkReminder();
  setTimeout(tidyPhotos, 4000); // after start-up, out of the way

  if (storageBlocked) {
    failSaved();
    toast("This browser is blocking storage — Docket works, but nothing will be saved. Export a backup before closing.", null, 9000);
  } else {
    var repaired = Object.keys(repairs);
    if (repaired.length) {
      repaired.forEach(function (key) { setPref(key + ".before-repair", repairs[key]); });
      save();
      saveJobs();
      saveWishlist();
      saveRecurring();
      toast("Some saved items were unreadable and were repaired — the original is kept as a backup", null, 9000);
    }
  }

  if (!storageBlocked && !readStore(HELP_KEY)) {
    openHelp(); // first run: show the guide
  } else if (!window.matchMedia("(pointer: coarse)").matches) {
    // ready to type on a computer; on a touch screen the page opens at the
    // top instead of jumping down to the box (and no keyboard pops up)
    $("newItem").focus();
  }
})();
