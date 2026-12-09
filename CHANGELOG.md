# Changelog

## v2.0.0 — 9 Dec 2026

Complete architectural cleanup, Antigravity-inspired visual overhaul, and
production release pipeline.

### Design & Contrast
- **Antigravity-inspired design system.** Replaced harsh `#000`/`#FFF` dark mode
  and washed-out light mode with calibrated obsidian-slate dark (`#13161D`
  canvas, `#DFE4EE` ink) and daylight porcelain light (`#FFFFFF` canvas,
  `#141824` ink, WCAG AA/AAA secondary contrast throughout).
- **Proportional typography.** Crisp native sans-serif UI and note prose by
  default, with `JetBrains Mono` reserved for code blocks, inline code, and
  keyboard badges. Switchable between Sans and Mono in Preferences (`⌘,`).
- **Streamlined editor chrome.** Consolidated stacked top bars into a single
  quiet toolbar with H1/H2, bold, italic, lists, links, code blocks (now with
  one-click **Copy**), undo/redo, live save indicator, and font size stepper.
- **Refined diagram palette.** Calibrated dark and light canvas surfaces with
  ink, slate, and accent stroke swatches and crisp blue selection handles.

### Architecture & Performance
- **Modular Rust core.** Split the 1,350-line `lib.rs` monolith into `vault`,
  `drawing`, `config`, `search`, `entitlements`, `error`, and `commands`.
- **In-memory Rust search & stats index (`VaultIndex`).** Sub-millisecond cached
  stats (`0.002 ms` release) and **58× faster** search (`0.38 ms` over 606
  notes), kept incrementally in sync on writes, renames, and deletes.
- **Zero per-keystroke Markdown serialization.** O(1) dirty marking on keystrokes
  with idle sync and flush hooks — **45% lower JS heap** (`19.6 MB` on 281k-char
  notes) and faster large-document typing (`6.4 ms` p50 / `11.9 ms` p95).
- **Dropped `framer-motion`.** Replaced with lightweight pure CSS transitions.
- **Production subscription readiness.** Added offline-verifiable license key
  entitlements (`entitlements.rs`) and a clean Preferences & Plan dialog (`⌘,`).
  All core local-first features remain free forever.

### CI & Distribution
- Added GitHub Actions CI (`.github/workflows/ci.yml`) and tag-triggered macOS
  DMG release workflow (`.github/workflows/release.yml`).
- Added one-click macOS download link and SHA-256 checksums on GitHub Releases.

### Verification
- 16 Rust unit tests (+ I/O & indexed search benchmark).
- 17 Vitest unit tests.
- 17 Playwright E2E tests (including automated WCAG contrast assertions and
  Preferences/Plan verification).

---

## v1.0.0 — 9 Dec 2026

First release of **Note Taker** with plain-feeling Tiptap editor, monochrome
diagram board, 127-icon data-engineering asset library, and local-first atomic
Markdown + JSON storage.
