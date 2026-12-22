import { test, expect, type Page } from "@playwright/test";

async function boot(page: Page) {
  await page.addInitScript(() => {
    (window as any).__CAIRN_HOOKS = true;
  });
  await page.goto("/");
  await page.waitForSelector(".tiptap-surface");
  await page.waitForTimeout(450);
}

const state = (page: Page) => page.evaluate(() => (window as any).__cairn.getState());

async function newNote(page: Page, name: string) {
  await page.locator(".section-actions .icon-btn").first().click();
  const rename = page.locator(".rename-input");
  await expect(rename).toBeVisible();
  await rename.fill(name);
  await rename.press("Enter");
  await page.waitForTimeout(350);
  await page.locator(".tiptap-surface").click();
}

test.describe("Note Taker", () => {
  test.beforeEach(async ({ page }) => {
    await boot(page);
  });

  test("boots into a restored workspace", async ({ page }) => {
    await expect(page.locator(".tab.active")).toContainText("Welcome to Note Taker");
    await expect(page.locator(".tree-row")).toContainText([
      "Data",
      "Learning",
      "Welcome to Note Taker",
    ]);
    await expect(page.locator(".tiptap-surface")).toContainText("Welcome to Note Taker");
    const s = await state(page);
    expect(s.vault).toBe("~/Note Taker Notes");
    expect(s.stats.notes).toBe(5);
  });

  test("autosaves rich text and restores it after reload", async ({ page }) => {
    await page.locator(".tiptap-surface").click();
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Written by a test. Note Taker remembers.");
    await expect
      .poll(async () => (await state(page)).phases["Welcome to Note Taker.md"], {
        timeout: 5000,
      })
      .toBe("saved");
    const s = await state(page);
    expect(
      s.tabs.find((t: any) => t.title === "Welcome to Note Taker").dirty,
    ).toBe(false);
    const md = s.tabs.find((t: any) => t.title === "Welcome to Note Taker").content;
    expect(md).toContain("Note Taker remembers.");

    await page.reload();
    await page.waitForSelector(".tiptap-surface");
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Welcome to Note Taker.md");
    });
    await expect(page.locator(".tiptap-surface")).toContainText("Note Taker remembers.");
  });

  test("creates, renames and saves a new note", async ({ page }) => {
    await newNote(page, "Scratch");
    await expect(page.locator(".tree-row", { hasText: "Scratch" })).toHaveCount(1);
    await expect(page.locator(".tab.active", { hasText: "Scratch" })).toBeVisible();
    await page.keyboard.type("One idea, one sketch.");
    await expect
      .poll(async () => (await state(page)).phases["Scratch.md"], { timeout: 5000 })
      .toBe("saved");
    const stored = await page.evaluate(() => {
      const files = JSON.parse(localStorage.getItem("cairn.mock.files.v1") || "{}");
      return files["Scratch.md"];
    });
    expect(stored).toContain("One idea, one sketch.");
  });

  test("formats with bold, italic, lists and note-wide text size", async ({ page }) => {
    await newNote(page, "Format Test");
    await page.keyboard.type("Hello bold italic world");
    await page.keyboard.press("Meta+a");
    await page.locator('button[title^="Bold"]').click();
    await page.locator('button[title^="Italic"]').click();
    await expect(page.locator(".tiptap-surface strong")).toHaveCount(1);
    await expect(page.locator(".tiptap-surface em")).toHaveCount(1);

    await page.locator(".tiptap-surface").click();
    await page.keyboard.press("Meta+a");
    await page.locator('button[title="Numbered list"]').click();
    await expect(page.locator(".tiptap-surface ol")).toHaveCount(1);

    const before = (await state(page)).editorFontSize;
    await page.locator('button[title="Larger note text"]').click();
    expect((await state(page)).editorFontSize).toBe(before + 1);
    await page.waitForTimeout(250);
    const persisted = await page.evaluate(
      () => JSON.parse(localStorage.getItem("cairn.mock.config.v1") || "{}").editorFontSize,
    );
    expect(persisted).toBe(before + 1);

    const md = await page.evaluate(() => {
      const s = (window as any).__cairn.getState();
      return s.tabs.find((t: any) => t.path === s.activePath).content;
    });
    expect(md).toContain("**");
    expect(md).toContain("1.");
  });

  test("adds a real code block with a language", async ({ page }) => {
    await newNote(page, "Code Test");
    await page.keyboard.type("A query:");
    await page.keyboard.press("Enter");
    await page.locator('button[title="Add code block"]').click();
    await page.waitForTimeout(250);
    await expect(page.locator(".code-block-node")).toHaveCount(1);
    await page.locator(".code-body").click();
    await page.keyboard.type("select 1;");
    await page.locator(".code-lang").selectOption("sql");
    await page.waitForTimeout(300);
    await page.locator(".tiptap-surface").click({ position: { x: 20, y: 20 } });
    await expect
      .poll(async () => (await state(page)).phases["Code Test.md"], { timeout: 5000 })
      .toBe("saved");
    const md = await page.evaluate(() => {
      const s = (window as any).__cairn.getState();
      return s.tabs.find((t: any) => t.path === s.activePath).content;
    });
    expect(md).toContain("```sql");
    expect(md).toContain("select 1;");

    await page.reload();
    await page.waitForSelector(".tiptap-surface");
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Code Test.md");
    });
    await page.waitForTimeout(400);
    await expect(page.locator(".code-block-node")).toHaveCount(1);
    await expect(page.locator(".code-lang")).toHaveValue("sql");
  });

  test("inserts links from the formatted toolbar", async ({ page }) => {
    await newNote(page, "Link Test");
    await page.keyboard.type("Airflow documentation");
    await page.keyboard.press("Meta+a");
    await page.locator('button[title="Insert link"]').click();
    await expect(page.locator(".link-popover")).toBeVisible();
    await page.locator(".link-popover input").fill("airflow.apache.org/docs");
    await page.locator(".link-popover .btn.primary").click();
    await page.waitForTimeout(300);
    await expect(page.locator(".tiptap-surface a")).toHaveCount(1);
    expect(await page.locator(".tiptap-surface a").getAttribute("href")).toBe(
      "https://airflow.apache.org/docs",
    );
    const md = await page.evaluate(() => {
      const s = (window as any).__cairn.getState();
      return s.tabs.find((t: any) => t.path === s.activePath).content;
    });
    expect(md).toContain("](https://airflow.apache.org/docs)");
  });

  test("command palette searches note text and opens the note", async ({ page }) => {
    await page.keyboard.press("Meta+k");
    await expect(page.locator(".palette")).toBeVisible();
    await page.locator(".palette-input").fill("Kafka");
    await expect(page.locator(".palette-sub", { hasText: "Events land in Kafka" })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.locator(".tab.active")).toContainText("Data Platform Sketch");
  });

  test("light and dark themes persist", async ({ page }) => {
    await page.locator('button[title^="Switch to light"]').click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem("cairn.mock.config.v1") || "{}").theme,
        ),
      )
      .toBe("light");
    await page.reload();
    await page.waitForSelector(".tiptap-surface");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("draws ink, undoes, redoes, selects all and deletes", async ({ page }) => {
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Data Platform Sketch.md");
    });
    await page.waitForTimeout(450);
    const before = await page.evaluate(() => (window as any).__canvasEngine.elements.length);
    await page.locator('button[title^="Pen"]').click();
    const box = (await page.locator(".canvas-pane").boundingBox())!;
    await page.mouse.move(box.x + 80, box.y + 520);
    await page.mouse.down();
    for (let i = 0; i < 26; i++) {
      await page.mouse.move(box.x + 80 + i * 9, box.y + 520 + Math.sin(i / 3) * 28, {
        steps: 2,
      });
    }
    await page.mouse.up();
    expect(
      await page.evaluate(() => (window as any).__canvasEngine.elements.length),
    ).toBe(before + 1);

    await page.locator(".canvas-pane").click({ position: { x: 50, y: 50 } });
    await page.keyboard.press("Meta+z");
    await expect
      .poll(() => page.evaluate(() => (window as any).__canvasEngine.elements.length))
      .toBe(before);
    await page.keyboard.press("Meta+Shift+z");
    await expect
      .poll(() => page.evaluate(() => (window as any).__canvasEngine.elements.length))
      .toBe(before + 1);
    await page.keyboard.press("Meta+a");
    await page.keyboard.press("Delete");
    await expect
      .poll(() => page.evaluate(() => (window as any).__canvasEngine.elements.length))
      .toBe(0);
    await page.keyboard.press("Meta+z");
    await expect
      .poll(() => page.evaluate(() => (window as any).__canvasEngine.elements.length))
      .toBe(before + 1);
  });

  test("creates a curved arrow with a bend handle", async ({ page }) => {
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Data Platform Sketch.md");
    });
    await page.waitForTimeout(400);
    const before = await page.evaluate(
      () => (window as any).__canvasEngine.elements.filter((e: any) => e.type === "arrow").length,
    );
    await page.locator('button[title^="Curved arrow"]').click();
    const box = (await page.locator(".canvas-pane").boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + 560);
    await page.mouse.down();
    for (let i = 0; i < 14; i++) {
      await page.mouse.move(box.x + 120 + i * 16, box.y + 560 - i * 3, { steps: 2 });
    }
    await page.mouse.up();
    await page.waitForTimeout(300);
    const arrows = await page.evaluate(() =>
      (window as any).__canvasEngine.elements.filter((e: any) => e.type === "arrow"),
    );
    expect(arrows.length).toBe(before + 1);
    const created = arrows[arrows.length - 1];
    expect(created.curve).toBeTruthy();
    expect(created.curve[0]).not.toBe(created.points[0][0]);
  });

  test("adds text with Excalidraw-style borderless editor", async ({ page }) => {
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Data Platform Sketch.md");
    });
    await page.waitForTimeout(400);
    await page.locator('button[title^="Text"]').click();
    const box = (await page.locator(".canvas-pane").boundingBox())!;
    await page.mouse.click(box.x + 120, box.y + 640);
    const editor = page.locator(".text-editor");
    await expect(editor).toBeVisible();
    const borderWidth = await page
      .locator(".text-editor-shell")
      .evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(borderWidth).toBe("0px");
    await editor.fill("Hello");
    await editor.press("Escape");
    await expect(editor).toHaveCount(0);
    const texts = await page.evaluate(() =>
      (window as any).__canvasEngine.elements
        .filter((e: any) => e.type === "text")
        .map((e: any) => e.text),
    );
    expect(texts).toContain("Hello");
  });

  test("asset library places Kafka and other data icons", async ({ page }) => {
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Data Platform Sketch.md");
    });
    await page.waitForTimeout(400);
    await page.locator('button[title="Assets"]').click();
    await expect(page.locator(".asset-panel")).toBeVisible();
    await expect(page.locator(".asset-cat")).toHaveCount(7);
    await page.locator(".asset-search-input").fill("Kafka");
    await expect(page.locator(".asset-tile")).toHaveCount(1);
    const before = await page.evaluate(
      () => (window as any).__canvasEngine.elements.filter((e: any) => e.type === "icon").length,
    );
    await page.locator(".asset-tile").first().click();
    await page.waitForTimeout(300);
    const icons = await page.evaluate(() =>
      (window as any).__canvasEngine.elements.filter((e: any) => e.type === "icon"),
    );
    expect(icons.length).toBe(before + 1);
    expect(icons[icons.length - 1].assetId).toBe("apachekafka");
  });

  test("split divider resizes the canvas", async ({ page }) => {
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Data Platform Sketch.md");
    });
    await page.waitForTimeout(400);
    const pane = page.locator(".canvas-pane");
    const before = (await pane.boundingBox())!.width;
    const divider = page.locator(".split-divider");
    const db = (await divider.boundingBox())!;
    await page.mouse.move(db.x + 4, db.y + 200);
    await page.mouse.down();
    await page.mouse.move(db.x - 140, db.y + 200, { steps: 8 });
    await page.mouse.up();
    const after = (await pane.boundingBox())!.width;
    expect(after).toBeGreaterThan(before + 100);
  });

  test("moves a note to the trash with confirmation", async ({ page }) => {
    const row = page.locator('.tree-row[data-path="Welcome to Note Taker.md"]');
    await row.click({ button: "right" });
    await page.getByRole("button", { name: "Move to trash" }).click();
    await expect(page.locator(".modal-title")).toContainText("Move this note to the trash?");
    await page.locator(".modal-actions .btn.danger").click();
    await expect(page.locator('.tree-row[data-path="Welcome to Note Taker.md"]')).toHaveCount(0);
  });

  test("canvas keyboard tools and zoom controls respond", async ({ page }) => {
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Data Platform Sketch.md");
    });
    await page.waitForTimeout(400);
    const pane = page.locator(".canvas-pane");
    await pane.click({ position: { x: 60, y: 60 } });
    await page.keyboard.press("p");
    await expect(page.locator('button[title^="Pen"]')).toHaveClass(/active/);
    await page.keyboard.press("c");
    await expect(page.locator('button[title^="Curved arrow"]')).toHaveClass(/active/);
    await page.keyboard.press("v");
    await expect(page.locator('button[title^="Select"]')).toHaveClass(/active/);
    await expect(page.locator(".zoom-value")).toHaveText("90%");
    await page.locator('button[title="Zoom in"]').click();
    await expect(page.locator(".zoom-value")).not.toHaveText("90%");
  });

  test("dark and light themes maintain calibrated WCAG contrast", async ({ page }) => {
    const measureContrast = () =>
      page.evaluate(() => {
        const parseRgb = (s: string) => {
          const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0];
        };
        const lum = ([r, g, b]: number[]) => {
          const toLin = (c: number) => {
            const v = c / 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
        };
        const ratio = (c1: string, c2: string) => {
          const l1 = lum(parseRgb(c1));
          const l2 = lum(parseRgb(c2));
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const editorBg = getComputedStyle(document.querySelector(".editor-pane")!).backgroundColor;
        const proseColor = getComputedStyle(document.querySelector(".tiptap-surface")!).color;
        const sidebarBg = getComputedStyle(document.querySelector(".sidebar")!).backgroundColor;
        const treeColor = getComputedStyle(document.querySelector(".tree-row")!).color;
        const crumbColor = getComputedStyle(document.querySelector(".doc-breadcrumb")!).color;
        return {
          prose: ratio(proseColor, editorBg),
          tree: ratio(treeColor, sidebarBg),
          crumb: ratio(crumbColor, editorBg),
        };
      });

    // Dark theme: comfortable, calm contrast (not harsh 21:1 #000/#FFF)
    const dark = await measureContrast();
    expect(dark.prose).toBeGreaterThan(10);
    expect(dark.prose).toBeLessThan(16.5);
    expect(dark.tree).toBeGreaterThan(6);

    // Light theme: crisp ink, zero washed-out secondary text
    await page.locator('button[title^="Switch to light"]').click();
    await page.waitForTimeout(250);
    const light = await measureContrast();
    expect(light.prose).toBeGreaterThan(12);
    expect(light.tree).toBeGreaterThan(6.5);
    expect(light.crumb).toBeGreaterThan(4.5);
  });

  test("preferences modal switches theme and typeface", async ({ page }) => {
    await page.keyboard.press("Meta+,");
    await expect(page.locator(".settings-modal")).toBeVisible();
    await page.locator(".segmented button", { hasText: "Mono" }).click();
    await expect(page.locator(".tiptap-wrap")).toHaveClass(/font-mono/);
    await page.locator(".segmented button", { hasText: "Light" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.keyboard.press("Escape");
    await expect(page.locator(".settings-modal")).toHaveCount(0);
  });

  test("cmd+ / cmd- / cmd+0 zoom editor and canvas cleanly", async ({ page }) => {
    // Editor text zoom
    await page.locator(".tiptap-surface").click();
    const initialSize = (await state(page)).editorFontSize;
    await page.keyboard.press("Meta+Equal");
    expect((await state(page)).editorFontSize).toBe(initialSize + 1);
    await page.keyboard.press("Meta+Minus");
    expect((await state(page)).editorFontSize).toBe(initialSize);
    await page.keyboard.press("Meta+Equal");
    await page.keyboard.press("Meta+Equal");
    await page.keyboard.press("Meta+Digit0");
    expect((await state(page)).editorFontSize).toBe(15);

    // Canvas zoom when canvas is focused
    const pane = page.locator(".canvas-pane");
    await pane.click({ position: { x: 80, y: 80 } });
    const beforeZoom = await page.evaluate(() => (window as any).__canvasEngine.camera.zoom);
    await page.keyboard.press("Meta+Equal");
    const zoomedIn = await page.evaluate(() => (window as any).__canvasEngine.camera.zoom);
    expect(zoomedIn).toBeGreaterThan(beforeZoom);
    await page.keyboard.press("Meta+Minus");
    const zoomedOut = await page.evaluate(() => (window as any).__canvasEngine.camera.zoom);
    expect(zoomedOut).toBeLessThan(zoomedIn);
    await page.keyboard.press("Meta+Digit0");
    const resetZoom = await page.evaluate(() => (window as any).__canvasEngine.camera.zoom);
    expect(resetZoom).toBeCloseTo(1, 2);
  });

  test("code blocks render VS Code syntax highlighting tokens", async ({ page }) => {
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Data/Airflow DAG.md");
    });
    await page.waitForTimeout(400);
    const kw = page.locator(".code-block-node .hljs-keyword").first();
    const str = page.locator(".code-block-node .hljs-string").first();
    await expect(kw).toBeVisible();
    await expect(str).toBeVisible();
    const [kwColor, strColor] = await Promise.all([
      kw.evaluate((el) => getComputedStyle(el).color),
      str.evaluate((el) => getComputedStyle(el).color),
    ]);
    expect(kwColor).not.toBe(strColor);
  });

  test("isolates drawings strictly per note when switching tabs", async ({ page }) => {
    // Draw a rectangle on Welcome note
    await page.locator('button[title^="Rectangle"]').click();
    const box = (await page.locator(".canvas-pane").boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + 180);
    await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 260, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(() => page.evaluate(() => (window as any).__canvasEngine.elements.length))
      .toBe(1);

    // Switch to another note — its canvas must start completely empty
    await page.evaluate(() => {
      void (window as any).__cairn.getState().openNote("Learning/How I Learn.md");
    });
    await page.waitForTimeout(350);
    expect(await page.evaluate(() => (window as any).__canvasEngine.elements.length)).toBe(0);

    // Draw an ellipse on the second note
    await page.locator('button[title^="Ellipse"]').click();
    await page.mouse.move(box.x + 120, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 300, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(() => page.evaluate(() => (window as any).__canvasEngine.elements[0]?.type))
      .toBe("ellipse");

    // Switch back to Welcome — must contain ONLY its original rectangle
    await page.locator(".tab", { hasText: "Welcome to Note Taker" }).click();
    await page.waitForTimeout(300);
    const welcomeEls = await page.evaluate(() => (window as any).__canvasEngine.elements);
    expect(welcomeEls.length).toBe(1);
    expect(welcomeEls[0].type).toBe("rect");

    // Switch back to How I Learn — must contain ONLY its ellipse
    await page.locator(".tab", { hasText: "How I Learn" }).click();
    await page.waitForTimeout(300);
    const learnEls = await page.evaluate(() => (window as any).__canvasEngine.elements);
    expect(learnEls.length).toBe(1);
    expect(learnEls[0].type).toBe("ellipse");
  });

  test("pastes images freely into notes and persists asset path", async ({ page }) => {
    await newNote(page, "Image Paste Test");
    await page.locator(".tiptap-surface").click();
    await page.evaluate(() => {
      const b64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], "shot.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      document.querySelector(".tiptap-surface")!.dispatchEvent(ev);
    });
    const img = page.locator(".note-image-node img");
    await expect(img).toBeVisible({ timeout: 5000 });
    expect(await img.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    await expect
      .poll(async () => (await state(page)).phases["Image Paste Test.md"], { timeout: 5000 })
      .toBe("saved");
    const md = await page.evaluate(() => {
      const s = (window as any).__cairn.getState();
      return s.tabs.find((t: any) => t.path === s.activePath).content;
    });
    expect(md).toContain(".notetaker/assets/");
  });

  test("idle board schedules no animation frames", async ({ page }) => {
    await page.evaluate(() => (window as any).__cairn.getState().openNote("Data Platform Sketch.md"));
    await page.waitForTimeout(1200);
    const idle = await page.evaluate(async () => {
      const original = window.requestAnimationFrame;
      let calls = 0;
      window.requestAnimationFrame = (cb) => {
        calls++;
        return original(cb);
      };
      await new Promise((r) => setTimeout(r, 600));
      window.requestAnimationFrame = original;
      return calls;
    });
    expect(idle).toBeLessThan(4);

    // Animated zoom still wakes the loop up and settles.
    const zoom = await page.evaluate(async () => {
      const engine = (window as any).__canvasEngine;
      engine.setZoom(3);
      engine.zoomToFit();
      await new Promise((r) => setTimeout(r, 1200));
      return { zoom: engine.camera.zoom, settled: engine.zoomTarget === null };
    });
    expect(zoom.settled).toBe(true);
    expect(zoom.zoom).toBeLessThan(3);
  });

  test("renaming right after typing keeps the unsaved text", async ({ page }) => {
    await newNote(page, "Before Rename");
    await page.keyboard.type("typed just before renaming");
    await page.evaluate(() =>
      (window as any).__cairn.getState().renameEntry("Before Rename.md", "After Rename"),
    );
    await expect(page.locator(".tiptap-surface")).toContainText("typed just before renaming");
    const tab = (await state(page)).tabs.find((t: any) => t.path === "After Rename.md");
    expect(tab.savedContent).toContain("typed just before renaming");
  });

  test("settings changed together are all persisted", async ({ page }) => {
    await page.evaluate(() => {
      const s = (window as any).__cairn.getState();
      s.setSplit(0.6);
      s.setEditorFontSize(19);
      s.openNote("Data Platform Sketch.md");
    });
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForSelector(".tiptap-surface");
    const after = await state(page);
    expect(after.split).toBeCloseTo(0.6);
    expect(after.editorFontSize).toBe(19);
    expect(after.activePath).toBe("Data Platform Sketch.md");
  });
});
