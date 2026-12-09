# Note Taker performance

Measured on **9 Dec 2026** · macOS 27.2.1 · Apple Silicon (arm64) · 1440×900 at
2× · production build (`vite build`, minified) · headless Chromium 1248 · warm
filesystem cache.

All measurements drive the real application UI: the Tiptap editor, the zustand
store, the Rust IPC bridge where applicable, and the custom canvas engine.

## Startup

| Metric | Result |
| --- | --- |
| `performance.mark("notetaker:booted")` (vault read + tab restore + first note) | **91.7 ms** |
| First contentful paint | **164 ms** |
| Navigation → `.tiptap-surface` visible (wall clock) | **166 ms** |
| DOMContentLoaded | 82.8 ms |

No network calls on boot. The 127-icon library is generated at build time and
bundled locally.

## Canvas

Scene: **1,000 elements** (rectangles, ellipses, arrows, text, freehand), camera
at 35%, around 475 objects in the viewport. Frame intervals sampled with
`requestAnimationFrame` while panning with trackpad-style wheel events.

| Metric | Result |
| --- | --- |
| Load 1,000 elements + first painted frame | **28.5 ms** |
| Pan — average frame | **16.67 ms** |
| Pan — p95 / max | **16.7 / 16.8 ms** |
| Freehand stroke — average | **16.67 ms** |
| Freehand stroke — p95 / max | **16.7 / 16.8 ms** |
| Dropped frames during pan / draw | **0** |

16.67 ms is the vsync boundary: the renderer is not the bottleneck. Icons are
SVG images cached per asset/theme colour; strokes are cached `Path2D` outlines;
everything is culled against the visible world rect.

## Typing

Keydown → two animation frames later (paint complete).

| Document | p50 | p95 | max |
| --- | --- | --- | --- |
| Normal note | **7.5 ms** | **12.2 ms** | 51.4 ms (one outlier) |
| 281,000-character note | **7.6 ms** | **14.3 ms** | 20.9 ms |

- Opening the 281k-character note (read + Markdown parse + Tiptap mount +
  two paints): **70 ms**.
- JS heap after the large-note test: **35.6 MB**.
- Average frame time during typing stayed at 16.67 ms; worst frame 16.8 ms.

Each edit is serialized back to Markdown for autosave. The serializer is fast
enough that even the 281k-character note stays around a 14 ms paint p95.

## Autosave

- Notes: 450 ms debounce, then one atomic write. End-to-end test ends with
  `dirty: false` and phase `saved`.
- Ink: element edits are committed synchronously on pointer-up; the drawing is
  written after the short store debounce. Quitting flushes pending note writes.
- Atomic writes use temp + `fsync` + `rename`.

## Rust I/O (native core)

`cargo test perf_smoke -- --ignored --nocapture` on a temporary vault.

| Operation | Result |
| --- | --- |
| Atomic write, 54 KB note, 100× | 472 ms total · **4.72 ms avg** (fsync-bound) |
| Read, 54 KB note, 100× | 3.5 ms total · **0.035 ms avg** |
| Create 600 notes | 2.64 s (4.4 ms each) |
| `list_tree` over 605 notes | **2.1–4.5 ms** |
| Full-text search over 606 files | **22 ms** |
| Vault stats over 606 files | **14–18 ms** |

## Reproduce

```bash
./scripts/perf.sh
```

Builds the production bundle, serves it on `:5184`, runs `scripts/perf.mjs`,
prints the JSON and writes `perf-results.json`.
