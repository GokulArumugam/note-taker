# Note Taker v2.0.0 Performance

Measured on **9 Dec 2026** · macOS · Apple Silicon (arm64) · 1440×900 at 2× ·
production build (`vite build`, minified, zero `framer-motion`) · headless
Chromium · warm filesystem cache.

## Summary (v2.0.0 vs v1.0.0)

| Metric | v1.0.0 | v2.0.0 | Improvement |
| --- | --- | --- | --- |
| JS Heap (281k-char note) | 35.6 MB | **19.6 MB** | **-45% memory** |
| Typing p50 / p95 (281k-char note) | 7.6 / 14.3 ms | **6.4 / 11.9 ms** | **-17% p95 latency** |
| Typing p50 / p95 (normal note) | 7.5 / 12.2 ms | **7.3 / 12.0 ms** | **0 dropped frames** |
| Canvas pan & draw (1,000 elements) | 16.67 ms (60 fps) | **16.67 ms (60 fps)** | **0 dropped frames** |
| Rust full-text search (606 notes) | 22.0 ms | **0.38 ms** (release) | **58× faster** |
| Rust vault stats (606 notes) | 14–18 ms | **0.002 ms** (release) | **>7,000× faster** |
| `list_tree` (605 notes) | 2.1–4.5 ms | **1.99 ms** (release) | Faster |
| Boot to `notetaker:booted` | 91.7 ms | **91.3 ms** | Zero network calls |

## What changed under the hood

1. **Lazy Markdown serialization in the editor hot path.** Keystrokes mark the
   tab dirty in O(1) without serializing the full ProseMirror tree or forcing
   React re-renders; serialization runs lazily on idle (160 ms) and flushes
   synchronously on save, tab switch, or window blur.
2. **Removed `framer-motion`.** Replaced runtime JS animation overhead with pure
   CSS keyframes and transitions.
3. **In-memory Rust `VaultIndex`.** Cached lowercase text and word counts per
   vault inside a `RwLock`, incrementally updated on note write, create, rename,
   and delete.
4. **Concurrency-safe atomic writes.** Temporary files include PID + monotonic
   sequence numbers before `fsync` + `rename`.

## Reproduce

```bash
./scripts/perf.sh
cd src-tauri && cargo test perf_smoke -- --ignored --nocapture
```
