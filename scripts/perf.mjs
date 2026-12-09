import { chromium } from "@playwright/test";
import fs from "node:fs";

const HEADLESS =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

const BASE = process.env.BASE_URL || "http://127.0.0.1:5184";
const browser = await chromium.launch({ executablePath: HEADLESS });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
await context.addInitScript(() => {
  window.__CAIRN_HOOKS = true;
  localStorage.clear();
});
const page = await context.newPage();
page.on("pageerror", (err) => console.log("page error:", err.message));
page.on("console", (m) => {
  if (m.type() === "error") console.log("console error:", m.text());
});

const t0 = Date.now();
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".tiptap-surface", { timeout: 15000 });
const wallToEditor = Date.now() - t0;
await page.waitForTimeout(500);

const boot = await page.evaluate(() => {
  const nav = performance.getEntriesByType("navigation")[0];
  const fcp = performance.getEntriesByName("first-contentful-paint")[0];
  const mark = performance.getEntriesByName("notetaker:booted")[0];
  return {
    domInteractive: nav ? nav.domInteractive : null,
    domContentLoaded: nav ? nav.domContentLoadedEventEnd : null,
    load: nav ? nav.loadEventEnd : null,
    fcp: fcp ? fcp.startTime : null,
    booted: mark ? mark.startTime : null,
  };
});

// open the sketch and benchmark a 1000-element scene
await page.evaluate(() => {
  window.__cairn.getState().openNote("Data Platform Sketch.md");
});
await page.waitForTimeout(500);

async function collectFrames(fn) {
  return page.evaluate(async (src) => {
    const engine = window.__canvasEngine;
    const run = new Function("engine", `return (${src})(engine)`);
    const frames = [];
    let last = performance.now();
    let running = true;
    const loop = (t) => {
      frames.push(t - last);
      last = t;
      if (running) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    await new Promise((r) => requestAnimationFrame(r));
    await run(engine);
    running = false;
    await new Promise((r) => requestAnimationFrame(r));
    frames.shift();
    const sorted = [...frames].sort((a, b) => a - b);
    const sum = frames.reduce((a, b) => a + b, 0);
    return {
      frames: frames.length,
      avg: +(sum / frames.length).toFixed(2),
      p50: +sorted[Math.floor(sorted.length * 0.5)].toFixed(2),
      p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
      max: +Math.max(...frames).toFixed(2),
    };
  }, fn);
}

const loadBench = await page.evaluate(async () => {
  const engine = window.__canvasEngine;
  const t = performance.now();
  engine.debugLoad(1000);
  engine.setZoom(0.35);
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
  return { loadAndFirstFrameMs: +(performance.now() - t).toFixed(2) };
});

const panBench = await collectFrames(`
  async (engine) => {
    const canvas = document.querySelector(".canvas-pane canvas");
    const rect = canvas.getBoundingClientRect();
    for (let i = 0; i < 180; i++) {
      canvas.dispatchEvent(new WheelEvent("wheel", {
        deltaX: 3, deltaY: 1, bubbles: true, cancelable: true,
        clientX: rect.left + 200, clientY: rect.top + 200,
      }));
      await new Promise((r) => requestAnimationFrame(r));
    }
  }
`);

// drawing performance (synthetic pointer, real engine path)
const drawBench = await page.evaluate(async () => {
  const engine = window.__canvasEngine;
  engine.debugLoad(0);
  engine.setZoom(1);
  engine.setTool("draw");
  const canvas = document.querySelector(".canvas-pane canvas");
  const rect = canvas.getBoundingClientRect();
  const ev = (type, x, y) =>
    canvas.dispatchEvent(
      new PointerEvent(type, {
        clientX: rect.left + x,
        clientY: rect.top + y,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        bubbles: true,
        cancelable: true,
      }),
    );
  const frames = [];
  let last = performance.now();
  let running = true;
  const loop = (t) => {
    frames.push(t - last);
    last = t;
    if (running) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  await new Promise((r) => requestAnimationFrame(r));
  ev("pointerdown", 90, 140);
  for (let i = 0; i < 150; i++) {
    const x = 90 + i * 2.4;
    const y = 220 + Math.sin(i / 12) * 70;
    ev("pointermove", x, y);
    await new Promise((r) => requestAnimationFrame(r));
  }
  ev("pointerup", 450, 220);
  running = false;
  await new Promise((r) => requestAnimationFrame(r));
  frames.shift();
  const sorted = [...frames].sort((a, b) => a - b);
  const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
  return {
    frames: frames.length,
    avg: +avg.toFixed(2),
    p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
    max: +Math.max(...frames).toFixed(2),
    elements: engine.elements.length,
  };
});

await page.screenshot({ path: "shots/bench-drawing.png" });

// typing latency in a normal note
await page.evaluate(() => {
  window.__cairn.getState().openNote("Learning/How I Learn.md");
});
await page.waitForTimeout(400);
await page.click(".tiptap-surface");
await page.evaluate(() => {
  window.__typing = [];
  window.__typingFrames = [];
  let down = 0;
  document.addEventListener(
    "keydown",
    (e) => {
      if (!(e.target instanceof Element) || !e.target.closest(".tiptap-surface")) return;
      down = performance.now();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => window.__typing.push(performance.now() - down));
      });
    },
    true,
  );
  let last = performance.now();
  let running = true;
  const loop = (t) => {
    window.__typingFrames.push(t - last);
    last = t;
    if (running) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__stopTypingFrames = () => {
    running = false;
  };
});

const sample =
  "Ownership means every value has one home. Borrowing is a lens, not a copy. ";
const text = sample.repeat(5);
const typeStart = Date.now();
await page.keyboard.type(text, { delay: 9 });
const typeWall = Date.now() - typeStart;
await page.waitForTimeout(350);
const typing = await page.evaluate(() => {
  window.__stopTypingFrames?.();
  const s = [...window.__typing].sort((a, b) => a - b);
  const frames = window.__typingFrames.slice(2);
  const fsum = frames.reduce((a, b) => a + b, 0);
  return {
    samples: s.length,
    p50: +(s[Math.floor(s.length * 0.5)] ?? 0).toFixed(2),
    p95: +(s[Math.floor(s.length * 0.95)] ?? 0).toFixed(2),
    max: +(s[s.length - 1] ?? 0).toFixed(2),
    avgFrame: +(fsum / frames.length).toFixed(2),
    worstFrame: +Math.max(...frames).toFixed(2),
  };
});

// autosave timing (mock localStorage) + save round trip
await page.waitForTimeout(650);
const saved = await page.evaluate(() => {
  const state = window.__cairn.getState();
  const tab = state.tabs.find((t) => t.path === state.activePath);
  return {
    dirty: tab?.dirty,
    phase: state.phases[state.activePath],
    bytes: tab?.content.length,
  };
});

// large document open + typing
await page.evaluate(() => {
  const files = JSON.parse(localStorage.getItem("cairn.mock.files.v1"));
  files["Large.md"] = Array.from({ length: 700 }, (_, i) =>
    `## Section ${i}\n\n` + "A line of thinking that keeps going, with words and more words. ".repeat(6),
  ).join("\n\n");
  localStorage.setItem("cairn.mock.files.v1", JSON.stringify(files));
});
await page.evaluate(() => window.__cairn.getState().refreshTree());
const openStart = Date.now();
const openLarge = await page.evaluate(async () => {
  const t = performance.now();
  await window.__cairn.getState().openNote("Large.md");
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
  return +(performance.now() - t).toFixed(2);
});
await page.waitForTimeout(400);
await page.click(".tiptap-surface");
await page.evaluate(() => {
  window.__typing2 = [];
  let down = 0;
  document.addEventListener(
    "keydown",
    (e) => {
      if (!(e.target instanceof Element) || !e.target.closest(".tiptap-surface")) return;
      down = performance.now();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => window.__typing2.push(performance.now() - down));
      });
    },
    true,
  );
});
await page.keyboard.type("The map is not the territory, but it is the handle. ".repeat(3), { delay: 9 });
await page.waitForTimeout(300);
const typingLarge = await page.evaluate(() => {
  const s = [...(window.__typing2 || [])].sort((a, b) => a - b);
  return {
    samples: s.length,
    p50: +(s[Math.floor(s.length * 0.5)] ?? 0).toFixed(2),
    p95: +(s[Math.floor(s.length * 0.95)] ?? 0).toFixed(2),
    max: +(s[s.length - 1] ?? 0).toFixed(2),
  };
});

const mem = await page.evaluate(() => ({
  heapMB: performance.memory
    ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1)
    : null,
  docChars: window.__cairn.getState().tabs.find((t) => t.path === "Large.md")?.content.length,
}));

const results = {
  base: BASE,
  boot,
  wallToEditorMs: wallToEditor,
  loadBench,
  panBench,
  drawBench,
  typing,
  typingLarge,
  typeWallMs: typeWall,
  saved,
  openLargeMs: openLarge,
  openLargeWallMs: Date.now() - openStart,
  mem,
};

fs.writeFileSync("perf-results.json", JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));

await browser.close();
