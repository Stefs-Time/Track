// Photos on entries: add, view, remove with Undo, and carry them through
// Export JSON, Import JSON and the automatic backup folder.
"use strict";

const { test } = require("@playwright/test");
const fs = require("node:fs");
const { check, iso, seed, state } = require("./helpers");

const T = iso(0), Y = iso(-1);
test.use({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });

/** A real JPEG, as a phone might take it (bigger than Docket keeps). */
async function photoFile(page, name, color, w = 2400, h = 1600) {
  const b64 = await page.evaluate(([c, w, h]) => {
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const g = cv.getContext("2d");
    g.fillStyle = c; g.fillRect(0, 0, w, h);
    g.fillStyle = "#fff"; g.fillRect(w / 4, h / 4, w / 2, h / 2);
    return cv.toDataURL("image/jpeg", 0.9).split(",")[1];
  }, [color, w, h]);
  return { name, mimeType: "image/jpeg", buffer: Buffer.from(b64, "base64") };
}
async function addPhotos(page, entryText, files) {
  const row = page.locator("#itemList li.entry", { hasText: entryText });
  await row.hover();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), row.locator(".icon.cam").click()]);
  await chooser.setFiles(files);
  await page.waitForFunction(() => /added|Couldn't|isn't a photo/.test(document.getElementById("toast").textContent));
}
const photoCount = () => new Promise((ok) => {
  const o = indexedDB.open("docket");
  o.onsuccess = () => {
    const db = o.result;
    if (!db.objectStoreNames.contains("photos")) { db.close(); ok(0); return; }
    const r = db.transaction("photos").objectStore("photos").count();
    r.onsuccess = () => { db.close(); ok(r.result); };
  };
});

test("snap the work, keep it with the entry, and bring it back from a backup", async ({ page, browser }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await seed(page, {
    "track.jobs.v1": [{ id: "j1", text: "Smith House", color: 0 }],
    "track.tasks.v1": { [T]: [{ id: "a", text: "Fitted kitchen units", job: "j1" }, { id: "b", text: "Admin" }], [Y]: [{ id: "c", text: "Measured up", job: "j1" }] }
  });
  await page.goto("/");

  // add two photos: they're shrunk, kept, and shown under the entry
  await addPhotos(page, "Fitted kitchen units", [await photoFile(page, "IMG_1.jpg", "#c63"), await photoFile(page, "IMG_2.jpg", "#36c")]);
  let s = await state(page);
  const ids = s.tasks[T][0].photos;
  check(Array.isArray(ids) && ids.length === 2, "the entry keeps the photos' ids");
  check(await page.evaluate(photoCount) === 2, "the pictures are stored on the device");
  await page.waitForSelector("#itemList .photos .thumb img[src]");
  check(await page.locator("#itemList li.entry").first().locator(".thumb").count() === 2, "thumbnails show under the entry");
  check((await page.textContent("#toast")).includes("2 photos added"), "it says so");

  // not a picture: refused politely
  await addPhotos(page, "Admin", [{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }]);
  check((await page.textContent("#toast")).includes("isn't a photo"), "a file that isn't a picture is refused");

  // the viewer: full size (shrunk to 1600 px), step through, close
  await page.locator("#itemList .thumb").first().click();
  await page.waitForSelector("#photoImg[src]");
  check(await page.textContent("#photoTitle") === "Photo 1 of 2", "the viewer opens on the photo clicked");
  const size = await page.evaluate(() => [document.getElementById("photoImg").naturalWidth, document.getElementById("photoImg").naturalHeight]);
  check(size[0] === 1600 && size[1] === 1067, "a big photo is kept at 1600 px on its long side: " + size);
  check((await page.textContent("#photoCap")).includes("Fitted kitchen units") && (await page.textContent("#photoCap")).includes("Smith House"), "the caption names the entry and job");
  await page.keyboard.press("ArrowRight");
  check(await page.textContent("#photoTitle") === "Photo 2 of 2", "→ moves on");
  check(await page.isDisabled("#photoNext"), "Next stops at the last photo");

  // Save a copy downloads the picture
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#photoSave")]);
  check(/^docket-\d{4}-\d{2}-\d{2}-photo-2\.jpg$/.test(dl.suggestedFilename()), "Save a copy downloads it as a JPEG");

  // remove, with Undo
  await page.click("#photoRemove");
  s = await state(page);
  check(s.tasks[T][0].photos.length === 1, "Remove photo takes it off the entry");
  check(await page.textContent("#photoTitle") === "Photo", "the viewer stays open on the one left");
  await page.keyboard.press("Escape");
  check(!(await page.isVisible("#photoOverlay")), "Esc closes the viewer");
  await page.click("#toast .undo");
  s = await state(page);
  check(s.tasks[T][0].photos.length === 2 && s.tasks[T][0].photos[1] === ids[1], "Undo puts it back where it was");

  // the Week and Job views show a count that opens them
  await page.click('#viewTabs button[data-view="week"]');
  check((await page.textContent("#weekView .pbadge")).trim() === "2", "the Week view shows how many photos");
  await page.click("#weekView .pbadge");
  check(await page.isVisible("#photoOverlay"), "…and opens them");
  await page.keyboard.press("Escape");
  await page.click('#viewTabs button[data-view="day"]');

  // Export JSON carries the pictures themselves
  const [exp] = await Promise.all([page.waitForEvent("download"), page.click("#exportBtn")]);
  const file = test.info().outputPath("backup.json");
  await exp.saveAs(file);
  const backup = JSON.parse(fs.readFileSync(file, "utf8"));
  check(backup._docket.version === 3, "the backup is format 3");
  check(Object.keys(backup._photos).length === 2 && backup._photos[ids[0]].data.length > 1000 && backup._photos[ids[0]].type === "image/jpeg", "…with both photos inside");

  // a fresh browser restores everything from that one file
  const ctx2 = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const p2 = await ctx2.newPage();
  await p2.addInitScript(() => localStorage.setItem("track.helpseen.v1", "1"));
  await p2.goto("/");
  await p2.setInputFiles("#importFile", file);
  await p2.waitForFunction(() => document.getElementById("toast").textContent.includes("Imported"));
  check((await p2.textContent("#toast")).includes("2 photos"), "importing says the photos came too");
  await p2.waitForSelector("#itemList .photos .thumb img[src]");
  check(await p2.locator("#itemList .thumb").count() === 2 && await p2.evaluate(photoCount) === 2, "the photos are back in the new browser");

  // a backup without its pictures (from an auto-backup folder): entries say
  // the photo isn't here, and the photos folder's files restore them
  const bare = JSON.parse(fs.readFileSync(file, "utf8"));
  delete bare._photos;
  const bareFile = test.info().outputPath("bare.json");
  fs.writeFileSync(bareFile, JSON.stringify(bare));
  const p3 = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  await p3.addInitScript(() => localStorage.setItem("track.helpseen.v1", "1"));
  await p3.goto("/");
  await p3.setInputFiles("#importFile", bareFile);
  await p3.waitForSelector("#itemList .thumb.missing");
  await p3.locator("#itemList .thumb").first().click();
  await p3.waitForSelector("#photoOverlay .pv-fig.missing");
  check((await p3.textContent("#photoOverlay .pv-missing")).includes("isn't on this device"), "a photo that wasn't restored says so");
  await p3.keyboard.press("Escape");
  const jpgs = await Promise.all(ids.map(async (id) => ({ ...(await photoFile(p3, id + ".jpg", "#999", 800, 600)) })));
  await p3.setInputFiles("#importFile", [...jpgs, { name: "holiday.jpg", mimeType: "image/jpeg", buffer: jpgs[0].buffer }]);
  await p3.waitForFunction(() => document.getElementById("toast").textContent.includes("restored"));
  check((await p3.textContent("#toast")).includes("2 photos restored · 1 skipped"), "photo files named like Docket's are restored, others skipped");
  await p3.waitForFunction(() => document.querySelectorAll("#itemList .thumb img[src]").length === 2);
  check(await p3.locator("#itemList .thumb.missing").count() === 0, "…and show again");

  check(errors.length === 0, "no page errors: " + errors.join(" | "));
});

test("deleting an entry keeps its photos for Undo; leftovers are tidied later", async ({ page }) => {
  await seed(page, { "track.tasks.v1": { [T]: [{ id: "a", text: "Fitted kitchen units" }] } });
  await page.goto("/");
  await addPhotos(page, "Fitted kitchen units", [await photoFile(page, "a.jpg", "#c63")]);
  await page.locator("#itemList li.entry").hover();
  await page.click("#itemList li.entry .icon.del");
  check(await page.evaluate(photoCount) === 1, "the picture stays while Undo is possible");
  await page.click("#toast .undo");
  await page.waitForSelector("#itemList .thumb img[src]");
  check(await page.locator("#itemList .thumb").count() === 1, "Undo brings the entry back with its photo");

  // an old picture nothing points at is removed when Docket next starts
  await page.locator("#itemList li.entry").hover();
  await page.click("#itemList li.entry .icon.del");
  await page.evaluate(() => new Promise((ok) => {
    const o = indexedDB.open("docket");
    o.onsuccess = () => {
      const st = o.result.transaction("photos", "readwrite").objectStore("photos");
      const all = st.getAll();
      all.onsuccess = () => { all.result.forEach((r) => { r.at = Date.now() - 2 * 3600000; st.put(r); }); };
      st.transaction.oncomplete = () => { o.result.close(); ok(); };
    };
  }));
  await page.reload();
  await page.waitForFunction(() => new Promise((ok) => {
    const o = indexedDB.open("docket");
    o.onsuccess = () => {
      const r = o.result.transaction("photos").objectStore("photos").count();
      r.onsuccess = () => { o.result.close(); ok(r.result === 0); };
    };
  }), null, { timeout: 15000, polling: 500 });
  check(true, "an unused picture is tidied away after the next start");
});
