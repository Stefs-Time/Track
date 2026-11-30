// Tags & filters, Quick phrases and Reminders: the roadmap's "Next" features
// that need no new saved data. (Photos have their own suite.)
"use strict";

const { test } = require("@playwright/test");
const { check, iso, seed, state } = require("./helpers");

const T = iso(0), Y = iso(-1), D2 = iso(-2), D9 = iso(-9), OLD = iso(-200);
test.use({ viewport: { width: 1360, height: 900 } });

function seedData() {
  return {
    "track.jobs.v1": [
      { id: "j1", text: "Smith House", color: 0 },
      { id: "j2", text: "Office fit-out", color: 1 },
      { id: "j3", text: "Old barn", color: 2, archived: true }
    ],
    "track.tasks.v1": {
      [T]: [{ id: "a", text: "Site meeting", job: "j1" }],
      [Y]: [
        { id: "b", text: "Fitted blinds #install", job: "j1" },
        { id: "c", text: "Emails and admin #admin" },
        { id: "d", text: "Barn roof check", job: "j3" }
      ],
      [D2]: [
        { id: "e", text: "Hung doors #install #Carpentry", job: "j2" },
        { id: "f", text: "Emails and admin #admin" },
        { id: "g", text: "Barn roof check", job: "j3" },
        { id: "h", text: "Site meeting", job: "j1" }
      ],
      [D9]: [{ id: "i", text: "Ordered timber", job: "j2" }, { id: "k", text: "C# and site.com/#top aren't tags" }],
      [OLD]: [{ id: "l", text: "Ordered timber", job: "j2" }]
    }
  };
}

test("tags: type #words, see them across every job, and filter reports by them", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await seed(page, seedData());
  await page.goto("/");

  const chips = await page.$$eval("#tagList .tagchip", (bs) => bs.map((b) => b.dataset.tag + ":" + b.querySelector(".tc").textContent));
  check(JSON.stringify(chips) === JSON.stringify(["admin:2", "install:2", "carpentry:1"]), "the Tags list counts each tag, busiest first, without case: " + chips);

  // a tag typed into a new entry shows at once, as a link in the text
  await page.fill("#newItem", "Measured windows #survey");
  await page.press("#newItem", "Enter");
  check(await page.locator("#itemList li.entry .tag", { hasText: "#survey" }).count() === 1, "a #tag in an entry is drawn as a tag");
  check(await page.locator('#tagList [data-tag="survey"]').count() === 1, "…and joins the Tags list");
  check(await page.getAttribute("#itemList li.entry .tag", "tabindex") === "-1", "inline tags stay out of the Tab order");

  // not tags: C#, a link's #fragment
  check(await page.locator('#tagList [data-tag="top"]').count() === 0, "C# and a link's #fragment aren't tags");

  // the Tag view: everything with that tag, across jobs
  await page.click('#tagList [data-tag="install"]');
  check(await page.textContent("#dayTitle") === "Tag" && await page.textContent("#navDate") === "#install", "clicking a tag opens its view");
  const rows = await page.$$eval("#tagView li.mini .mt", (l) => l.map((x) => x.textContent));
  check(rows.length === 2 && rows.some((r) => r.startsWith("Hung doors")) && rows.some((r) => r.startsWith("Fitted blinds")), "it lists every entry with the tag");
  check(await page.locator("#tagView .jobpill").count() === 2, "each shows its job");
  check(await page.locator('#tagList [data-tag="install"]').getAttribute("aria-current") === "true", "the open tag is marked in the list");
  check(await page.locator("#prevDay").isDisabled(), "a tag isn't a stretch of dates: no ← →");

  // a tag clicked inside an entry opens it too, and case doesn't matter
  await page.locator("#tagView .tag", { hasText: "#Carpentry" }).click();
  check(await page.textContent("#navDate") === "#carpentry", "an inline tag opens its view");

  // Reports: filter by tag
  await page.click("#reportBtn");
  check(await page.inputValue("#repTag") === "carpentry", "Reports opens on the tag being looked at");
  await page.selectOption("#repPeriod", "all");
  await page.selectOption("#repTag", "admin");
  check((await page.textContent("#repSum")).startsWith("2 entries"), "the tag filter counts only tagged entries");
  await page.selectOption("#repJob", "j1");
  check((await page.textContent("#repSum")).startsWith("Nothing logged"), "job and tag filters combine");
  await page.click("#reportClose");

  // removing the tag from its last entry empties the view gracefully
  await page.click('#tagList [data-tag="survey"]');
  await page.locator("#tagView li.mini").first().hover();
  await page.click("#tagView li.mini .icon.del");
  check((await page.textContent("#tagView")).includes("Nothing is tagged #survey"), "a tag with nothing left says so");
  check(errors.length === 0, "no page errors: " + errors.join(" | "));
});

test("quick phrases: what you log often, one tap away", async ({ page }) => {
  await seed(page, seedData());
  await page.goto("/");
  const phrases = () => page.$$eval("#phraseBar .pt", (l) => l.map((x) => x.textContent));

  let p = await phrases();
  check(p.includes("Emails and admin #admin"), "a wording logged on two days is offered");
  check(!p.includes("Site meeting"), "one already logged on the open day isn't");
  check(!p.includes("Barn roof check"), "one on an archived job isn't");
  check(!p.includes("Ordered timber"), "one used once lately (the other long ago) isn't");
  check(!p.includes("Hung doors #install #Carpentry"), "one logged once isn't");

  // a tap logs it on the open day, with its job
  await page.locator("#phraseBar .padd", { hasText: "Emails and admin" }).click();
  let s = await state(page);
  check(s.tasks[T].some((it) => it.text === "Emails and admin #admin" && !it.job), "tapping a phrase logs it");
  check(!(await phrases()).includes("Emails and admin #admin"), "…and it leaves the chips for today");

  // on another day it's offered again; ✕ hides it for good
  await page.click("#prevDay"); // yesterday already has it
  await page.click("#prevDay");
  await page.click("#prevDay"); // three days ago: nothing logged
  p = await phrases();
  check(p.includes("Site meeting") && p.includes("Emails and admin #admin"), "another day offers them again");
  const siteChip = page.locator("#phraseBar .phrase", { hasText: "Site meeting" });
  check(await siteChip.evaluate((el) => getComputedStyle(el).getPropertyValue("--job").trim() !== ""), "a phrase shows its job's colour");
  await page.locator("#phraseBar .phrase", { hasText: "Emails and admin" }).locator(".phide").click();
  check(!(await phrases()).includes("Emails and admin #admin"), "✕ stops suggesting it");
  check((await page.textContent("#toast")).includes("won't be suggested"), "…and says so");
  await page.reload();
  await page.click("#prevDay"); await page.click("#prevDay"); await page.click("#prevDay");
  check(!(await phrases()).includes("Emails and admin #admin"), "…even after a reload");
  await page.locator("#phraseBar .padd", { hasText: "Site meeting" }).click();
  s = await state(page);
  check(s.tasks[iso(-3)].some((it) => it.text === "Site meeting" && it.job === "j1"), "a phrase on a job is logged on that job");
});

test("reminders: a nudge when recurring tasks are due, while Docket is open", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // a stand-in for system notifications, and a page that isn't being looked at
    window.__notes = [];
    function N(title, opts) { window.__notes.push({ title: title, body: opts && opts.body }); }
    N.permission = "granted";
    N.requestPermission = () => Promise.resolve("granted");
    window.Notification = N;
    if (sessionStorage.getItem("test.hidden")) {
      Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
      document.hasFocus = () => false;
    }
  });
  await seed(page, {
    "track.recurring.v1": [
      { id: "r1", text: "Timesheet", days: [0, 1, 2, 3, 4, 5, 6] },
      { id: "r2", text: "Check emails" }
    ]
  });
  await page.goto("/");

  check(await page.getAttribute("#remindOn", "aria-checked") === "false", "reminders start off");
  check(await page.isDisabled("#remindTime"), "the time waits until they're on");

  // turned on after today's time has passed: no nudge for today
  await page.click("#remindOn");
  check(await page.getAttribute("#remindOn", "aria-checked") === "true", "the switch turns them on");
  check((await page.textContent("#toast")).includes("Reminder on —"), "it says when");
  await page.fill("#remindTime", "00:00");
  await page.dispatchEvent("#remindTime", "change");
  let prefs = await page.evaluate(() => [localStorage.getItem("track.reminders.v1"), localStorage.getItem("track.reminded.v1")]);
  check(JSON.parse(prefs[0]).on === true && prefs[1] !== null, "a time already past today waits until tomorrow");

  // due while looking at Docket: a message in the app, once
  await page.evaluate(() => localStorage.removeItem("track.reminded.v1"));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("toast").textContent.includes("due today"));
  check((await page.textContent("#toast")).includes("1 recurring task due today"), "looking at Docket, the nudge is a message in the app");
  check(await page.evaluate(() => window.__notes.length) === 0, "…not a system notification");
  await page.reload();
  await page.waitForTimeout(400);
  check(!(await page.textContent("#toast")).includes("due today"), "only once a day");

  // due while Docket is in the background: a system notification
  await page.evaluate(() => { localStorage.removeItem("track.reminded.v1"); sessionStorage.setItem("test.hidden", "1"); });
  await page.reload();
  await page.waitForFunction(() => window.__notes.length > 0);
  const note = await page.evaluate(() => window.__notes[0]);
  check(note.title === "1 recurring task due today" && note.body === "Timesheet", "in the background it's a notification naming the tasks");

  // nothing due: no nudge
  await page.evaluate(() => sessionStorage.removeItem("test.hidden"));
  await page.reload();
  await page.click(".duebar .dskip");
  await page.evaluate(() => localStorage.removeItem("track.reminded.v1"));
  await page.reload();
  await page.waitForTimeout(400);
  check(!(await page.textContent("#toast")).includes("due today"), "with nothing due, no nudge");

  // turning off
  await page.click("#remindOn");
  prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("track.reminders.v1")));
  check(prefs.on === false && await page.isDisabled("#remindTime"), "the switch turns them off again");
  check(errors.length === 0, "no page errors: " + errors.join(" | "));
});
