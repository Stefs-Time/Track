// Stability under the conditions that used to break Docket: blocked storage,
// damaged saved data (impossible dates included), oversized imports, two
// open tabs, and undo after later changes.
"use strict";

const { test } = require("@playwright/test");
const { check, iso, seed, state, importFile } = require("./helpers");

const T = iso(0);

test("starts and works when the browser blocks storage", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const blocked = () => { throw new DOMException("The operation is insecure.", "SecurityError"); };
    Storage.prototype.getItem = blocked;
    Storage.prototype.setItem = blocked;
    Storage.prototype.removeItem = blocked;
  });
  await page.goto("/");
  check(await page.isVisible("#newItem"), "the app renders");
  check((await page.textContent("#savedPill")).includes("Not saved"), "the saved pill says nothing is being saved");
  check((await page.textContent("#toast")).includes("blocking storage"), "a message explains why");
  check(!(await page.isVisible("#helpOverlay .modal")), "the first-run guide doesn't pile on top");
  await page.fill("#newItem", "Still works");
  await page.press("#newItem", "Enter");
  check(await page.locator("#itemList li.entry").count() === 1, "logging still works for the session");
  check(errors.length === 0, "no page errors " + JSON.stringify(errors));
});

test("damaged saved data is repaired, with the original kept", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const damaged = {
    [T]: [null, { text: 5 }, { id: "noText" }, "plain string", { text: "no id" }, { id: "dup", text: "first" }, { id: "dup", text: "second" }],
    "not-a-date": [{ id: "z", text: "x" }],
    "2026-01-01": "not a list"
  };
  await seed(page, {
    "track.tasks.v1": damaged,
    "track.jobs.v1": [{ text: "Job without id" }, null, { id: "j1", text: "Real", color: 99 }],
    "track.wishlist.v1": [{ text: "wish without id" }, 42]
  });
  await page.goto("/");
  const texts = await page.locator("#itemList li.entry .txt").allTextContents();
  check(JSON.stringify(texts) === JSON.stringify(["5", "plain string", "no id", "first", "second"]), "every readable entry is kept: " + JSON.stringify(texts));
  const s = await state(page);
  const ids = s.tasks[T].map((e) => e.id);
  check(new Set(ids).size === ids.length && ids.every((id) => typeof id === "string" && id), "every entry has its own id");
  check(s.jobs.length === 2 && s.jobs.every((j) => j.id && Number.isInteger(j.color) && j.color >= 0 && j.color < 8), "jobs get ids and valid colours");
  check(s.wish.length === 1 && s.wish[0].id, "the wishlist keeps its readable item, with an id");
  const backup = await page.evaluate(() => localStorage.getItem("track.tasks.v1.before-repair"));
  check(backup && JSON.parse(backup)["not-a-date"], "the original data is kept as a backup before repair");
  check((await page.textContent("#toast")).includes("repaired"), "the repair is reported");

  // the repaired entries behave normally
  const second = page.locator("#itemList li.entry", { hasText: "second" });
  await second.hover();
  await second.locator(".icon.del").click();
  check(!(await state(page)).tasks[T].some((e) => e.text === "second"), "deleting the second of two duplicate-id entries removes the right one");
  check((await state(page)).tasks[T].some((e) => e.text === "first"), "…and leaves the first alone");
  check(errors.length === 0, "no page errors " + JSON.stringify(errors));
});

test("unreadable JSON is backed up rather than overwritten", async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("test.seeded")) return;
    localStorage.setItem("test.seeded", "1");
    localStorage.setItem("track.helpseen.v1", "1");
    localStorage.setItem("track.tasks.v1", "{not json");
  });
  await page.goto("/");
  check(await page.isVisible("#newItem"), "the app starts with an empty log");
  check(await page.evaluate(() => localStorage.getItem("track.tasks.v1.before-repair")) === "{not json", "the unreadable text is kept");
});

test("two open tabs see each other's changes instead of overwriting them", async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("track.helpseen.v1", "1"));
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto("/");
  await b.goto("/");
  await a.fill("#newItem", "From tab A");
  await a.press("#newItem", "Enter");
  await b.waitForFunction(() => document.querySelectorAll("#itemList li.entry").length === 1);
  check(await b.locator("#itemList li.entry", { hasText: "From tab A" }).count() === 1, "tab B shows tab A's entry without reloading");
  await b.fill("#newItem", "From tab B");
  await b.press("#newItem", "Enter");
  await a.waitForFunction(() => document.querySelectorAll("#itemList li.entry").length === 2);
  const s = await state(a);
  check(JSON.stringify(s.tasks[T].map((e) => e.text)) === JSON.stringify(["From tab A", "From tab B"]), "both entries are saved: " + JSON.stringify(s.tasks[T]));
});

test("undo never throws away work done after the action", async ({ page }) => {
  await seed(page, { "track.tasks.v1": { [T]: [{ id: "a", text: "Old entry" }] } });
  await page.goto("/");
  await page.click("#clearAllBtn");
  await page.click("#clearGo");
  await page.fill("#newItem", "Logged after the clear");
  await page.press("#newItem", "Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  const s = await state(page);
  check(JSON.stringify((s.tasks[T] || []).map((e) => e.text)) === JSON.stringify(["Logged after the clear"]), "the new entry survives Ctrl+Z");
  check((await page.textContent("#toast")).includes("Nothing to undo"), "it explains why it didn't undo");

  // while nothing has changed, undo still works
  const row = page.locator("#itemList li.entry").first();
  await row.hover();
  await row.locator(".icon.del").click();
  await page.locator("body").click({ position: { x: 700, y: 820 } });
  await page.keyboard.press("Control+z");
  check((await state(page)).tasks[T].length === 1, "an undo with nothing changed since still works");
});

test("a toast never blocks the button underneath it", async ({ page }) => {
  await seed(page, {});
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/");
  await page.click("#helpBtn");
  await page.evaluate(() => {
    const t = document.getElementById("toast");
    t.textContent = "A long message that sits over the bottom of the screen for a while";
    t.classList.add("show");
  });
  await page.click("#helpDone", { timeout: 3000 });
  check(!(await page.isVisible("#helpOverlay .modal")), "the guide's button is clickable through the toast");
});

test("impossible dates are dropped, never shown as another day", async ({ page }) => {
  await seed(page, {
    "track.tasks.v1": { [T]: [{ id: "a", text: "Real day" }], "2026-02-30": [{ id: "b", text: "No such day" }], "2026-13-01": [{ id: "c", text: "No such month" }] }
  });
  await page.goto("/");
  const s = await state(page);
  check(JSON.stringify(Object.keys(s.tasks)) === JSON.stringify([T]), "only real dates are kept: " + Object.keys(s.tasks));
  check((await page.evaluate(() => localStorage.getItem("track.tasks.v1.before-repair"))).includes("No such day"), "the original is kept as a backup");

  // a backup carrying one is imported without it
  const file = test.info().outputPath("odd.json");
  require("node:fs").writeFileSync(file, JSON.stringify({ "2025-02-29": [{ text: "Not a leap year" }], "2024-02-29": [{ text: "Leap day" }] }));
  await importFile(page, "#importFile", file);
  const after = await state(page);
  check(!after.tasks["2025-02-29"] && after.tasks["2024-02-29"], "import skips the impossible day and keeps the real one");
});

test("a file far too big to be a backup is refused, not read", async ({ page }) => {
  await seed(page, {});
  await page.goto("/");
  // CSV: 25 MB is far beyond years of entries
  await page.setInputFiles("#csvFile", { name: "huge.csv", mimeType: "text/csv", buffer: Buffer.alloc(26 * 1024 * 1024, 32) });
  await page.waitForFunction(() => document.getElementById("toast").textContent.includes("too large"));
  check((await page.textContent("#toast")).includes("nothing was imported"), "a huge CSV is refused and nothing is imported");
  // JSON may carry photos, so its limit is 250 MB. The file is made in the
  // page (zero-filled, never read) rather than sent over from the test.
  await page.evaluate(() => {
    document.getElementById("toast").textContent = "";
    const file = new File([new ArrayBuffer(251 * 1024 * 1024)], "huge.json", { type: "application/json" });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById("importFile");
    input.files = dt.files;
    input.dispatchEvent(new Event("change"));
  });
  await page.waitForFunction(() => document.getElementById("toast").textContent.includes("too large"));
  check((await page.textContent("#toast")).includes("nothing was imported"), "a huge JSON is refused and nothing is imported");
});

test("skipping a due task in one tab clears it in the other", async ({ context }) => {
  await context.addInitScript((dow) => {
    localStorage.setItem("track.helpseen.v1", "1");
    if (!localStorage.getItem("track.recurring.v1")) localStorage.setItem("track.recurring.v1", JSON.stringify([{ id: "r", text: "Timesheet", days: [dow] }]));
  }, new Date().getDay());
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto("/");
  await b.goto("/");
  check(await b.isVisible("#dueBar"), "both tabs offer it");
  await a.click("#dueBar .dskip");
  await b.waitForFunction(() => document.getElementById("dueBar").hidden);
  check(true, "the other tab drops it too");
});
