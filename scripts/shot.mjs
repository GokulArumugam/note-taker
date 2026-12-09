import { chromium } from "@playwright/test";
import fs from "node:fs";

fs.mkdirSync("shots", { recursive: true });

const HEADLESS =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

const browser = await chromium.launch({ executablePath: HEADLESS });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});

page.on("pageerror", (err) => console.log("page error:", err.message));
page.on("console", (msg) => {
  if (msg.type() === "error") console.log("console error:", msg.text());
});

await page.addInitScript(() => {
  window.__CAIRN_HOOKS = true;
  localStorage.clear();
});
await page.goto("http://127.0.0.1:5184/");
await page.waitForFunction(() => window.__cairn);
await page.waitForTimeout(700);

await page.evaluate(() => {
  const store = window.__cairn;
  store.getState().openNote("Welcome to Note Taker.md");
  store.getState().openNote("Data Platform Sketch.md");
});
await page.waitForTimeout(800);
await page.screenshot({ path: "shots/01-dark.png" });

await page.evaluate(() => window.__cairn.getState().toggleTheme());
await page.waitForTimeout(500);
await page.screenshot({ path: "shots/02-light.png" });
await page.evaluate(() => window.__cairn.getState().toggleTheme());
await page.waitForTimeout(300);

// quick open
await page.keyboard.press("Meta+k");
await page.waitForTimeout(300);
await page.locator(".palette-input").fill("Kafka");
await page.waitForTimeout(500);
await page.screenshot({ path: "shots/03-palette.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(250);

// asset library
await page.locator('button[title="Assets"]').click();
await page.waitForTimeout(500);
await page.screenshot({ path: "shots/04-assets.png" });
await page.locator('.asset-head button[title="Close assets"]').click();
await page.waitForTimeout(200);

// code-block formatting
await page.evaluate(() => {
  window.__cairn.getState().openNote("Data/Airflow DAG.md");
});
await page.waitForTimeout(500);
await page.locator(".code-block-node").first().scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await page.screenshot({ path: "shots/05-code.png" });

// curved arrow + selection
await page.evaluate(() => {
  window.__cairn.getState().openNote("Data Platform Sketch.md");
});
await page.waitForTimeout(500);
const pane = await page.locator(".canvas-pane").boundingBox();
await page.locator('button[title^="Curved arrow"]').click();
await page.mouse.move(pane.x + 100, pane.y + 560);
await page.mouse.down();
for (let i = 0; i < 14; i++) {
  await page.mouse.move(pane.x + 120 + i * 16, pane.y + 560 - i * 3, { steps: 2 });
}
await page.mouse.up();
await page.waitForTimeout(400);
await page.screenshot({ path: "shots/06-curved-arrow.png" });

// two-line text editor
await page.locator('button[title^="Text"]').click();
await page.mouse.click(pane.x + 110, pane.y + 665);
await page.waitForTimeout(350);
await page.screenshot({ path: "shots/07-text-entry.png" });
await page.locator(".text-editor").press("Escape");
await page.waitForTimeout(200);

// empty canvas / welcome
await page.evaluate(() => {
  window.__cairn.getState().openNote("Welcome to Note Taker.md");
});
await page.waitForTimeout(500);
await page.screenshot({ path: "shots/08-empty-canvas.png" });

// narrow
await page.setViewportSize({ width: 1180, height: 780 });
await page.waitForTimeout(500);
await page.screenshot({ path: "shots/09-narrow.png" });

// focus mode
await page.setViewportSize({ width: 1440, height: 900 });
await page.evaluate(() => window.__cairn.getState().toggleFocus());
await page.waitForTimeout(450);
await page.screenshot({ path: "shots/10-focus.png" });

await browser.close();
console.log("shots done");
