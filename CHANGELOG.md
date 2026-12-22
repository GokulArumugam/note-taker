# Changelog

## v2.3.0 — 22 Dec 2026

### Distribution
- **Universal build:** one DMG for Apple Silicon and Intel Macs.
- **Developer ID signing and notarization** in `scripts/build.sh`, used
  automatically when a certificate and notary profile are available.
  `scripts/release.sh` refuses to publish a DMG that is not notarized.

### Opening folders
- The folder name in the sidebar opens a menu with **recent folders**, and
  `⌘O` / File → Open Folder… opens any other folder.
- A folder is checked before switching. If it is missing, blocked by macOS, or
  far too broad (such as the whole home folder), the reason is shown and the
  current folder stays open.
- If the last folder is missing at startup, the app says so and offers recent
  folders instead of silently creating a new one.
- `.markdown` and `.mdown` files are recognised, as are image links relative to
  the note.

### Fixed
- **Viewing a note written by another app could rewrite it** and destroy tables,
  front matter, checkboxes and HTML. Blocks you do not edit are now saved exactly
  as they were; tables, front matter and HTML are shown as editable source.
- Changes made by other apps are picked up when the window gets focus. If both
  sides changed, the other version is kept as a “(conflict copy)”.
- `⌘Z` after switching notes could bring back text from the previous note.
- One unreadable subfolder no longer breaks search for the whole folder.
- Renaming only the capitalisation of a note works.
- Saving keeps file permissions and respects read-only files.
- `⌘Q` could drop the last moment of typing; it now saves before quitting.
- Renaming a note right after typing could lose the newest text.
- Settings changed within the same moment could overwrite each other.
- Deleting a note permanently erased its drawing. It is now kept in
  `.notetaker/trash-drawings/`.
- A tab whose save failed could be closed, discarding the text.
- Scala code blocks were not highlighted.

### Performance
- The board draws only when something changes, instead of 60 times a second.
- Creating, renaming or deleting a note re-reads only changed files, not the
  whole vault.
- Search builds previews only for the results it shows.
- Images move between the interface and Rust as raw bytes, not JSON or base64.

---

## v2.2.0 — 10 Dec 2026

- **100% free & open-source:** Removed all subscription, plan, and license-key
  scaffolding from both the Rust core and the UI. Preferences (`⌘,`) now focuses
  purely on Appearance, Typeface, Font Size, and Vault management.
- **Public repository release:** Made `GokulArumugam/note-taker` public with
  direct DMG downloads and a working one-command macOS installer (`scripts/install.sh`).

---

## v2.1.1 — 10 Dec 2026

- **Fixed broken macOS bundle signature (`is damaged / Move to Bin`):** Configured
  `"signingIdentity": "-"` in Tauri and added post-build `codesign --force --deep --sign -`
  plus strict `codesign --verify --deep --strict` verification on the `.app`
  *inside* the packaged DMG so `Info.plist` and `Resources` are properly sealed.
- **Added one-command installer ([scripts/install.sh](scripts/install.sh)):**
  Downloads the latest GitHub Release DMG, installs to `/Applications/Note Taker.app`,
  verifies the signature, and launches cleanly on any Apple Silicon Mac.

---

## v2.1.0 — 9 Dec 2026

Polish pass addressing workflow, visual craft, and media ergonomics.

- **Excalidraw-style canvas text entry:** Removed the dashed box and horizontal
  divider line when typing text on the board; pressing `Esc` commits typed text
  instead of discarding it.
- **Keyboard zoom (`⌘+`, `⌘-`, `⌘0`):** Context-aware zoom shortcuts now zoom
  the diagram canvas when focused, or scale note text size when writing.
- **VS Code syntax-highlighted code blocks:** Powered by `lowlight` with
  calibrated VS Code Dark+ and Light+ token palettes across SQL, Python, Rust,
  TypeScript, Go, Bash, JSON, YAML, and more.
- **Herdr-style connected curved tabs:** Active tabs rise seamlessly from the
  workspace surface with rounded top corners and concave bottom shoulders.
- **Strict per-note drawing isolation:** `CanvasEngine` now binds `docPath`
  internally, deep-clones snapshots, clears pending timers on note switches, and
  flushes the previous note before switching.
- **Free image paste & drop:** Paste screenshots (`⌘V`), drag-drop images, or
  insert via toolbar with zero fixed narrow margins and a drag-to-resize handle.
  Images are deduplicated and stored locally in `.notetaker/assets/`.
- **Unified macOS app icon:** Replaced the legacy icon with a native macOS
  squircle matching the in-app Note Taker monogram.

---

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
