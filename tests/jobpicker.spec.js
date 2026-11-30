// The Job boxes are real dropdowns: they list every job on click, not only
// what matches the text already in the box, and work from the keyboard.
"use strict";

const { test } = require("@playwright/test");
const { check, iso, seed, state } = require("./helpers");

const T = iso(0), Y = iso(-1), OLD = iso(-30);
test.use({ viewport: { width: 1360, height: 900 } });

function seedData() {
  return {
    "track.jobs.v1": [
      { id: "j1", text: "Smith House", color: 0 },
      { id: "j2", text: "Office fit-out", color: 1 },
      { id: "j3", text: "Garden shed", color: 2 },
      { id: "j4", text: "Old barn", color: 3, archived: true }
    ],
    "track.tasks.v1": {
      [T]: [{ id: "a", text: "Fitted handles", job: "j2" }],
      [Y]: [{ id: "b", text: "Measured windows", job: "j1" }],
      [OLD]: [{ id: "c", text: "Shed base", job: "j3" }]
    }
  };
}
const menuNames = (page) => page.$$eval("#jobMenu [role=option]", (os) => os.map((o) => o.querySelector(".jn").textContent));

test("the Job box is a dropdown of every job", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await seed(page, seedData());
  await page.goto("/");

  check(await page.getAttribute("#newJob", "list") === null, "no browser suggestion list is attached");
  check(await page.getAttribute("#newJob", "role") === "combobox", "the box is announced as a combobox");

  // clicking opens the whole list, most recent work first, archived left out
  await page.click("#newJob");
  check(await page.isVisible("#jobMenu"), "clicking the box opens the dropdown");
  check(await page.getAttribute("#newJob", "aria-expanded") === "true", "aria-expanded follows it");
  check(JSON.stringify(await menuNames(page)) === JSON.stringify(["No job", "Office fit-out", "Smith House", "Garden shed"]),
    "it lists No job, then every active job by most recent work");

  // pick with the mouse: the job is set, the menu closes, typing moves on
  await page.click("#jobMenu [data-job='Smith House']");
  check(!(await page.isVisible("#jobMenu")), "picking closes it");
  check(await page.inputValue("#newJob") === "Smith House", "the picked job is set");
  check(await page.evaluate(() => document.activeElement.id) === "newItem", "focus moves on to the entry");

  // with a job already set, the full list still shows (not just matches), current one ticked
  await page.click("#jobWrap .jobtoggle");
  check((await menuNames(page)).length === 4, "a set box still lists every job");
  check(await page.getAttribute("#jobMenu [data-job='Smith House']", "aria-selected") === "true", "the current job is marked");
  check(await page.locator("#jobMenu .jobopt.active").getAttribute("data-job") === "Smith House", "the highlight starts on it");

  // keyboard: ↓ then Enter picks the next one; Esc closes without changing
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  check(await page.inputValue("#newJob") === "Garden shed", "↓ Enter picks the next job");
  await page.focus("#newJob");
  await page.keyboard.press("ArrowDown");
  check(await page.isVisible("#jobMenu"), "↓ opens it from the keyboard");
  await page.keyboard.press("Escape");
  check(!(await page.isVisible("#jobMenu")) && await page.inputValue("#newJob") === "Garden shed", "Esc closes it and keeps the job");

  // No job clears it
  await page.click("#newJob");
  await page.click("#jobMenu .jobopt.none");
  check(await page.inputValue("#newJob") === "", "No job clears the box");

  // typing narrows the list and offers a new job
  await page.fill("#newJob", "s");
  check(JSON.stringify(await menuNames(page)) === JSON.stringify(["Smith House", "Garden shed", "New job “s”"]), "typing filters, and offers a new job");
  await page.fill("#newJob", "Kitchen refit");
  await page.click("#jobMenu .jobopt.create");
  await page.fill("#newItem", "Stripped cupboards");
  await page.press("#newItem", "Enter");
  const s = await state(page);
  check(s.jobs.some((j) => j.text === "Kitchen refit"), "a new job is made from the dropdown");

  // an archived job's name is offered as one that comes back
  await page.click("#newJob");
  await page.fill("#newJob", "old barn");
  check((await page.textContent("#jobMenu")).includes("archived"), "typing an archived job's name says it's archived");

  check(errors.length === 0, "no page errors: " + errors.join(" | "));
});

test("editing an entry uses the same dropdown", async ({ page }) => {
  await seed(page, seedData());
  await page.goto("/");
  await page.locator("#itemList li").first().dblclick();
  const box = page.locator("#itemList li.editing .jobwrap input");
  await box.click();
  check((await menuNames(page)).length === 4, "the editor's job box lists every job");
  await page.click("#jobMenu [data-job='Garden shed']");
  check(await box.inputValue() === "Garden shed", "the picked job lands in the editor");
  check(await page.locator("#itemList li.editing").count() === 1, "picking doesn't save or close the editor");
  await page.click("#itemList li.editing .save");
  const s = await state(page);
  check(s.tasks[T][0].job === "j3", "saving keeps the picked job");
});
