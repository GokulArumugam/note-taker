# Note Taker

**Plain notes. Real diagrams. No Markdown syntax in your face.**

A local-first macOS app for learning and system design. The left pane is a
rich-text note that feels like a text file with a toolbar, never like a Markdown
editor. The right pane is a monochrome diagram board with a 127-icon asset
library for data and software architecture.

![Note Taker, dark](shots/01-dark.png)

## What it does

- **Plain-text feel, real formatting.** Bold, italic, bullet and numbered lists,
  links, and code blocks from a compact toolbar. Under the hood the note stays a
  portable Markdown file; the syntax is never shown.
- **Code blocks as blocks.** One click inserts a bordered, language-labelled code
  block. Pick Rust, Python, SQL, Scala, Java, JSON, YAML and more; the language is
  preserved in the file.
- **Text size your way.** `A−` / `A+` scales the whole page from 12–24 px and
  remembers your choice.
- **A board for every note.** Freehand ink, rectangles, ellipses, diamonds,
  straight and **curved arrows**, text, eraser, selection, resize, undo/redo.
- **An icon library built for data engineers.** Spark, Kafka, Databricks,
  Snowflake, Airflow, Hive, Flink, NiFi, Hadoop, HBase, Cassandra, ClickHouse,
  DuckDB, Postgres, MySQL, MongoDB, Redis, BigQuery, Superset, Looker, Grafana,
  Prometheus, Prefect, dbt, Iceberg, Redshift, S3, AWS, Azure, Tableau, Power BI,
  SQL Server, Oracle — plus services, queues, caches, users, locks, APIs,
  containers, Kubernetes, Terraform, Git, tables, databases and diagram shapes.
  Search, filter by category, click to place.
- **Strictly black and white.** Black background with white ink in dark mode;
  white with black in light mode. No accent colours, no coloured syntax.
- **Autosave, local-first.** Atomic file writes for notes and drawings. No
  account, no network calls.
- **Snappy.** 60 fps at 1,000 canvas elements; ~92 ms to interactive; keystroke
  paint p95 ~12 ms.

![Light theme](shots/02-light.png)

## The editor

The toolbar has exactly the controls the notes need: bold, italic, both list
styles, link, code block, undo/redo, and note-wide text size.

![Formatting and code](shots/05-code.png)

Links are inserted through a small popover, and `⌘`-click opens them in the
browser. Code blocks have a language dropdown and can be typed into directly.

Lists auto-continue; `Tab` indents inside code; `⌘B` / `⌘I` work from the
keyboard. No Markdown delimiters ever appear on the page.

Text entry on the board matches the familiar two-line dashed box: type on the
first line, keep going below, `⌘↵` to commit, `Esc` to cancel.

![Two-line text entry](shots/07-text-entry.png)

## The board

Curved arrows are a real tool. Drag to create an arc, then drag the middle
handle to bend it. Straight arrows remain one-drag simple.

![Curved arrow with bend handle](shots/06-curved-arrow.png)

The monochrome asset library opens from the grid button in the canvas toolbar.
Click an icon to drop it at the centre of the visible board, then drag it where
you want it.

![Monochrome asset library](shots/04-assets.png)


## Keyboard

| Shortcut | Action |
| --- | --- |
| `⌘K` | Quick open / commands |
| `⌘N` / `⌘⇧N` | New note / folder |
| `⌘S` | Force save (autosave is always on) |
| `⌘W` | Close tab |
| `⌘1` / `⌘2` | Toggle sidebar / canvas |
| `⌘3` | Reset split |
| `⌘⇧F` | Focus mode |
| `⌘⇧L` | Dark ⇄ light |
| `⌘B` / `⌘I` | Bold / italic |
| `⌘Z` / `⌘⇧Z` | Undo / redo (text, or ink when the board is focused) |
| `⌘A`, `⌘D`, `⌫` | Select all ink, duplicate, delete |
| `V H P R O D A C T E` | Select, pan, pen, rect, ellipse, diamond, arrow, curved arrow, text, eraser |
| `space` + drag | Pan |
| `⌘` + scroll | Zoom |
| `⇧` / `⌥` | Constrain / draw from centre |
| `⇧1` | Zoom board to fit |

`L` still draws a straight line and `M` selects the highlighter even though they
are not in the compact toolbar.

## Install the v1 build

1. Download `NoteTaker_1.0.0_aarch64.dmg` from
   [Releases](https://github.com/GokulArumugam/note-taker/releases).
2. Open the DMG and drag **Note Taker** into Applications.
3. This build is ad-hoc signed, not notarized. On first launch, right-click the
   app → **Open**. If macOS still quarantines it, run:

```bash
xattr -dr com.apple.quarantine "/Applications/Note Taker.app"
```

It is an Apple Silicon build (arm64), macOS 11+.

## Running it

Requirements: macOS 11+, Rust 1.77+ (`cargo`), Node 20+, Xcode command line
tools.

```bash
./scripts/dev.sh        # development app
./scripts/build.sh      # release .app
open ~/Applications/Note\ Taker.app
# installer image:
open release/NoteTaker_0.1.0_aarch64.dmg
```

On first launch Note Taker creates a starter vault at `~/Note Taker Notes`
(outside macOS's protected folders, so no permission dialog). Use the vault
switcher to open any other folder — including an Obsidian vault. macOS may ask
for permission when you pick a protected folder such as Documents.

On this machine Rust lives in
`~/.rustup/toolchains/stable-aarch64-apple-darwin/bin`; the scripts add it to
`PATH` automatically.

## Storage & safety

Notes are still portable Markdown, even though the editor hides the syntax.
Each note owns a drawing sidecar:

```
Note Taker Notes/
  Welcome to Note Taker.md
  Data Platform Sketch.md
  Data/Airflow DAG.md
  .notetaker/
    drawings/<sha256-of-note-path>.json
    trash/
```

- Atomic note/drawing writes: temp file, `fsync`, `rename`.
- Deletes move to the hidden trash folder, timestamped.
- Rename a note or folder and its drawing sidecars move too.
- Path traversal and symlink escapes are rejected in the Rust core.

## Architecture

```
┌──────────────────────────── macOS app (Tauri 2) ────────────────────────────┐
│  React + TypeScript                            Rust core                   │
│  ├─ Tiptap/ProseMirror rich editor            ├─ atomic note/drawing writes │
│  ├─ Markdown round-trip (tiptap-markdown)     ├─ path + symlink containment │
│  ├─ custom CanvasEngine (2D, rAF)             ├─ trash, rename migrations   │
│  ├─ 127-icon monochrome asset library         ├─ full-text search           │
│  ├─ zustand store + autosave scheduler        ├─ config, seed vault, dialogs│
│  └─ command palette, tree, tabs, motion        └─ 14 unit tests              │
└─────────────────────────────────────────────────────────────────────────────┘
```

- `src-tauri/src/lib.rs` — every filesystem operation.
- `src/components/Editor.tsx` — Tiptap editor, toolbar, custom code-block node.
- `src/canvas/engine.ts` — rendering, curved arrows, icons, selection, history.
- `src/canvas/assets.ts` + `src/assets/library.json` — asset registry and SVG
  image cache. Regenerate icons with `npm run assets` (Simple Icons for brands,
  Lucide for generic line icons).
- `src/components/CanvasPane.tsx` — canvas chrome, asset panel, text overlay.

## Testing

```bash
npm test                 # 17 unit tests (geometry, curves, fuzzy matching)
npx playwright test      # 15 end-to-end UI tests
cd src-tauri && cargo test   # 14 Rust tests (+1 ignored I/O benchmark)
./scripts/perf.sh        # production build + benchmark
./scripts/shots.sh       # regenerate screenshots
```

The Playwright suite covers rich-text autosave + reload, bold/italic/lists,
code blocks with language persistence, links, note-wide text size, theme
persistence, ink undo/redo/delete, curved arrows, the two-line text editor,
asset placement, split resizing, trash confirmation and keyboard tools.

Performance details: [PERF.md](PERF.md).

## Honest limitations

- Font size is per-note (global page size), not per-selection. Markdown cannot
  represent arbitrary inline sizes, so the toolbar scales the page.
- No file watcher yet: external edits while a note is open are not merged.
- Arrows do not bind to shapes; moving a shape leaves its arrow behind.
- Whole-element eraser, no partial stroke erase, no image embeds, no sync.
- Some trademarks (AWS, S3, Azure, dbt, Iceberg, Redshift, SQL Server, Oracle,
  Tableau, Power BI) are represented as letter badges because Simple Icons no
  longer ships those marks; all icons are monochrome by design.
- The UI screenshots were captured from the production web bundle in headless
  Chromium because macOS screen-recording permission was not granted to the
  build agent. The native app wraps the same assets.

Credits: Tiptap/ProseMirror, TipTap Markdown, Simple Icons (CC0), Lucide (ISC),
JetBrains Mono (OFL), Tauri.
