import { test, expect, type Page } from "@playwright/test";

const JOBS = "/Users/me/notes/job-hunt";
const FOREIGN = `---
title: Job hunt
tags: [a, b]
---

# Companies

| Company | Stage |
| ------- | ----- |
| Acme    | Phone |

- [ ] apply
- [x] resume

* star bullet

Line one  
line two<br>html <b>bold</b>

<!-- private comment -->

[[Other Note]] and ~~gone~~ and $x_1$ footnote[^1]

#### Deep heading

[docs][ref]

[ref]: https://example.com
[^1]: the note
`;

async function boot(page: Page, setup: Record<string, unknown> = {}) {
  await page.addInitScript(
    ({ jobs, foreign, setup }) => {
      const w = window as any;
      w.__CAIRN_HOOKS = true;
      w.__mockVaults = {
        [jobs]: { "Plan.md": foreign, "Companies/Acme.markdown": "# Acme\n", "cv.pdf": "" },
        "/Users/me/pdfs": { "a.pdf": "", "b.pdf": "" },
      };
      w.__mockPick = jobs;
      if (setup.config && !localStorage.getItem("cairn.mock.config.v1"))
        localStorage.setItem("cairn.mock.config.v1", JSON.stringify(setup.config));
    },
    { jobs: JOBS, foreign: FOREIGN, setup },
  );
  await page.goto("/");
  await page.waitForSelector(".tiptap-surface, .empty");
  await page.waitForTimeout(300);
}
const state = (page: Page) => page.evaluate(() => (window as any).__cairn.getState());
const file = (page: Page, path: string) =>
  page.evaluate(([v, p]) => (window as any).__mockVaults[v][p], [JOBS, path]);
const open = (page: Page, path: string) =>
  page.evaluate((p) => (window as any).__cairn.getState().openVault(p), path);

test("opens an existing folder from the sidebar menu and switches back", async ({ page }) => {
  await boot(page);
  await page.locator(".vault-row").click();
  await page.getByRole("button", { name: "Open folder…" }).click();
  await expect(page.locator(".vault-name")).toHaveText("job-hunt");
  await expect(page.locator(".tree-label", { hasText: "Plan" })).toBeVisible();
  await expect(page.locator(".tree-label", { hasText: "Acme" })).toBeVisible();

  await page.locator(".vault-row").click();
  await page.locator(".menu-item", { hasText: "Note Taker Notes" }).click();
  await expect(page.locator(".vault-name")).toHaveText("Note Taker Notes");
  await expect(page.locator(".tree-label", { hasText: "Plan" })).toHaveCount(0);
});

test("a folder that fails to open leaves the current one untouched", async ({ page }) => {
  await boot(page);
  const before = await state(page);
  expect(await open(page, "/Users/me/gone")).toBe(false);
  await expect(page.locator(".toast")).toContainText("could not be found");
  const after = await state(page);
  expect(after.vault).toBe(before.vault);
  expect(after.activePath).toBe(before.activePath);
});

test("a missing folder at startup offers a way out", async ({ page }) => {
  await boot(page, {
    config: { vault: "/Users/me/gone", theme: "dark", recentVaults: [JOBS] },
  });
  await expect(page.locator(".empty-notice")).toContainText("could not be found");
  await page.locator(".empty-recent button").click();
  await expect(page.locator(".vault-name")).toHaveText("job-hunt");
  await expect(page.locator(".tiptap-surface")).toBeVisible();
});

test("a folder without Markdown says so and can start a note", async ({ page }) => {
  await boot(page);
  await open(page, "/Users/me/pdfs");
  await expect(page.locator(".toast")).toContainText("2 other files are not shown");
  await page.locator(".empty-actions .btn.primary").click();
  await expect(page.locator(".rename-input")).toBeVisible();
});

test("viewing another app's note never rewrites it", async ({ page }) => {
  await boot(page);
  await open(page, JOBS);
  for (const path of ["Plan.md", "Companies/Acme.markdown", "Plan.md"]) {
    await page.evaluate((p) => (window as any).__cairn.getState().openNote(p), path);
    await page.locator(".tiptap-surface").click();
    await page.waitForTimeout(250);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  }
  await page.waitForTimeout(700);
  expect(await file(page, "Plan.md")).toBe(FOREIGN);
  expect((await state(page)).tabs.every((t: any) => !t.dirty)).toBe(true);
});

test("editing one paragraph changes only that paragraph", async ({ page }) => {
  await boot(page);
  await open(page, JOBS);
  await page.evaluate(() => (window as any).__cairn.getState().openNote("Plan.md"));
  await expect(page.locator(".raw-block").first()).toContainText("title: Job hunt");
  await expect(page.locator('li[data-checked="true"]')).toContainText("resume");
  await page.locator(".tiptap-surface p", { hasText: "Other Note" }).click();
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type(" EDITED");
  await expect.poll(() => file(page, "Plan.md")).toContain("EDITED");
  expect(await file(page, "Plan.md")).toBe(
    FOREIGN.replace("footnote[^1]\n", "footnote[^1] EDITED\n"),
  );
});

test("ticking a checkbox saves standard task Markdown", async ({ page }) => {
  await boot(page);
  await open(page, JOBS);
  await page.evaluate(() => (window as any).__cairn.getState().openNote("Plan.md"));
  await page.locator('ul[data-type="taskList"] input').first().click();
  await expect.poll(() => file(page, "Plan.md")).toContain("- [x] apply\n- [x] resume");
  expect(await file(page, "Plan.md")).toContain("| Acme    | Phone |");
});

test("picks up edits made by other apps, and keeps both sides of a conflict", async ({ page }) => {
  await boot(page);
  await open(page, JOBS);
  const write = (text: string) =>
    page.evaluate(
      ([v, t]) => ((window as any).__mockVaults[v]["Companies/Acme.markdown"] = t),
      [JOBS, text],
    );
  await page.evaluate(() => (window as any).__cairn.getState().openNote("Companies/Acme.markdown"));
  await page.waitForTimeout(300);
  await write("# Acme\n\nfrom elsewhere\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".tiptap-surface")).toContainText("from elsewhere");

  await write("# Acme\n\ntheirs\n");
  await page.locator(".tiptap-surface p").last().click();
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type(" mine");
  await expect.poll(() => file(page, "Companies/Acme.markdown")).toContain("from elsewhere mine");
  expect(await file(page, "Companies/Acme (conflict copy).markdown")).toContain("theirs");
});

test("undo never brings in text from the previous note", async ({ page }) => {
  await boot(page);
  await open(page, JOBS);
  await page.evaluate(() => (window as any).__cairn.getState().openNote("Companies/Acme.markdown"));
  await page.locator(".tiptap-surface").click();
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(700);
  expect(await file(page, "Companies/Acme.markdown")).toBe("# Acme\n");
});

test("double-click renaming a tab without changes closes the field", async ({ page }) => {
  await boot(page);
  await page.locator(".tab").first().dblclick();
  await page.locator(".tab-rename").press("Enter");
  await expect(page.locator(".tab-rename")).toHaveCount(0);
});
