# Note Taker

**Plain notes. Real diagrams. Built in Rust for macOS.**

A fast, local-first macOS app for learning and system design. The left pane is a
calm rich-text note editor backed by portable Markdown files; the right pane is
a 60 fps diagram board with a 127-icon architecture asset library.

### Download for macOS (Apple Silicon)

[![Download Note Taker v2.1.1](https://img.shields.io/badge/Download_for_macOS_(arm64)-Note_Taker_v2.1.1.dmg-2563EB?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/GokulArumugam/note-taker/releases/latest/download/NoteTaker-macOS-arm64.dmg)

> Direct link: [NoteTaker-macOS-arm64.dmg](https://github.com/GokulArumugam/note-taker/releases/latest/download/NoteTaker-macOS-arm64.dmg) · [All Releases & SHA-256 Checksums](https://github.com/GokulArumugam/note-taker/releases)

![Note Taker, dark](shots/01-dark.png)

## What it does

- **Plain-text feel, real formatting.** Headings, bold, italic, bullet and
  numbered lists, links, and code blocks from a single quiet toolbar. Notes stay
  portable `.md` files on disk without Markdown syntax cluttering the page.
- **Code blocks built for engineers.** One click inserts a language-labelled
  code block (Rust, Python, SQL, Scala, Java, JSON, YAML, and more) with a
  built-in **Copy** button.
- **Calibrated Dark & Light themes.** Obsidian-slate dark mode avoids harsh
  `#000/#FFF` eye strain; daylight light mode passes WCAG AA/AAA contrast across
  every sidebar item, tab, breadcrumb, and canvas label.
- **Proportional or Monospace prose.** Crisp native sans-serif prose by default
  (with `JetBrains Mono` for code), or switch to monospace in Preferences (`⌘,`).
- **A diagram board for every note.** Freehand ink, rectangles, ellipses,
  diamonds, straight and **curved arrows** with bend handles, text, eraser,
  selection, resize, undo/redo, and 2× PNG export.
- **127-icon data & software architecture library.** Spark, Kafka, Databricks,
  Snowflake, Airflow, Hive, Flink, NiFi, Hadoop, HBase, Cassandra, ClickHouse,
  DuckDB, Postgres, MySQL, MongoDB, Redis, BigQuery, Superset, Looker, Grafana,
  Prometheus, Prefect, dbt, Iceberg, Redshift, S3, AWS, Azure, Tableau, Power BI,
  Kubernetes, Terraform, Docker, Git, and core diagram primitives.
- **Local-first, atomic & fast.** Atomic writes (`temp + fsync + rename`),
  in-memory Rust search index (`VaultIndex`), 60 fps canvas at 1,000 elements,
  19.6 MB JS heap even on 281k-character notes, and zero network calls.

![Light theme](shots/02-light.png)

## Editor & code blocks

![Formatting and code](shots/05-code.png)

Links are inserted via popover and open with `⌘`-click. Code blocks keep their
language in standard fenced Markdown and include one-click copy.

## Architecture board & assets

![Curved arrow with bend handle](shots/06-curved-arrow.png)

![Asset library](shots/04-assets.png)

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘K` | Quick open & instant Rust full-text search |
| `⌘,` | Preferences & Plan |
| `⌘N` / `⌘⇧N` | New note / folder |
| `⌘S` | Force save (autosave is always on) |
| `⌘W` | Close tab |
| `⌘1` / `⌘2` | Toggle sidebar / canvas |
| `⌘3` | Reset split |
| `⌘⇧F` | Focus mode |
| `⌘⇧L` | Dark ⇄ light theme |
| `⌘B` / `⌘I` | Bold / italic |
| `⌘Z` / `⌘⇧Z` | Undo / redo (context-aware: editor or board) |
| `⌘A`, `⌘D`, `⌫` | Select all ink, duplicate, delete |
| `V H P R O D A C T E` | Select, pan, pen, rect, ellipse, diamond, arrow, curved arrow, text, eraser |
| `space` + drag | Pan canvas |
| `⌘` + scroll | Zoom canvas |
| `⇧1` | Zoom board to fit |

## Installing from GitHub Releases

### Option A — Browser DMG download
1. Click **Download for macOS (arm64)** above to download `NoteTaker-macOS-arm64.dmg`.
2. Open the DMG and drag **Note Taker** into **Applications**.
3. Because this release is ad-hoc signed (not yet Apple Developer notarized), browsers attach macOS's `com.apple.quarantine` flag. On first install, run this once in Terminal so macOS opens it cleanly:

```bash
xattr -cr "/Applications/Note Taker.app" && open "/Applications/Note Taker.app"
```

### Option B — One-command Terminal install (no quarantine dialog)
```bash
zsh <(curl -fsSL https://raw.githubusercontent.com/GokulArumugam/note-taker/main/scripts/install.sh)
```
*(Works with `gh` auth on private repos too: clone or run `./scripts/install.sh`.)*

Requires macOS 11+ on Apple Silicon (arm64).

## Architecture

```
┌──────────────────────────── macOS App (Tauri 2) ─────────────────────────────┐
│  Lean React + TypeScript UI                    Modular Rust Core             │
│  ├─ Tiptap editor (lazy Markdown sync)        ├─ vault.rs (atomic I/O, CRUD) │
│  ├─ Custom 60 fps 2D CanvasEngine             ├─ search.rs (VaultIndex cache)│
│  ├─ 127-icon SVG asset registry               ├─ drawing.rs (SHA-256 sidecar)│
│  ├─ Zustand store (zero framer-motion)        ├─ config.rs (atomic JSON)     │
│  ├─ Antigravity CSS token system              ├─ entitlements.rs (Free/Pro)  │
│  └─ Command palette & Preferences (⌘,)        └─ commands.rs (Tauri IPC)     │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Storage layout

```
~/Note Taker Notes/
  Welcome to Note Taker.md
  Data Platform Sketch.md
  Data/Airflow DAG.md
  .notetaker/
    drawings/<sha256-of-note-path>.json
    trash/
```

## Development & testing

Requirements: macOS 11+, Rust 1.77+ (`cargo`), Node 20+, Xcode Command Line Tools.

```bash
./scripts/dev.sh                  # run desktop app in dev mode
./scripts/build.sh                # build release .app bundle
npm test                          # 17 Vitest unit tests
npm run test:ui                   # 17 Playwright E2E + WCAG contrast tests
cd src-tauri && cargo test        # 16 Rust core unit tests
./scripts/perf.sh                 # production build + performance benchmark
./scripts/shots.sh                # regenerate UI screenshots
```

See [PERF.md](PERF.md) for benchmark numbers and [CHANGELOG.md](CHANGELOG.md)
for release history.
