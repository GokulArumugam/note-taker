# Changelog

## v1.0.0 — 9 Dec 2026

First release of **Note Taker**.

### Notes
- Plain-feeling rich-text editor with a visible formatting toolbar: bold,
  italic, bullet list, numbered list, links, code blocks, undo/redo.
- Bordered, language-labelled code blocks (Rust, Python, SQL, Scala, Java,
  JSON, YAML, …) with language preserved in the Markdown file.
- Note-wide text size (12–24 px) remembered across launches.
- Markdown stays on disk but is hidden from the editing surface. Autosave with
  atomic writes, per-tab restore, folder tree, quick open, trash.

### Canvas
- Per-note monochrome diagram board: pen, highlighter, rectangle, ellipse,
  diamond, line, straight arrow, curved arrow with draggable bend handle, text,
  eraser, selection, resize, duplicate, undo/redo, PNG export.
- Two-line dashed text entry with `⌘↵` commit and `Esc` cancel.
- 127-icon asset library for data and software architecture: Spark, Kafka,
  Databricks, Snowflake, Airflow, Hive, Flink, NiFi, Hadoop, HBase, Cassandra,
  ClickHouse, DuckDB, Postgres, MySQL, MongoDB, Redis, BigQuery, Superset,
  Looker, Grafana, Prometheus, Prefect, dbt, Iceberg, Redshift, S3/AWS/Azure
  badges, Tableau/Power BI badges, SQL Server/Oracle badges, plus services,
  queues, caches, users, locks, APIs, containers, Kubernetes, Terraform, Git,
  tables and diagram shapes.

### Design
- Strictly monochrome: black/white in dark mode, white/black in light mode.
  JetBrains Mono throughout. No coloured syntax or accents.
- Renamed app, bundle, menus, icon and starter vault to Note Taker.
- Hidden storage migrated from `.cairn/` to `.notetaker/`.

### Verification
- 17 unit tests, 15 Playwright end-to-end tests, 14 Rust tests.
- 60 fps at 1,000 canvas elements; 91.7 ms boot; typing p95 12.2 ms (14.3 ms
  in a 281k-character note).

### Known limits
- Text size is page-wide, not per-selection.
- No file watcher; external edits to an open note are not merged.
- Arrows do not bind to shapes; eraser removes whole elements.
- Assets are click-to-place (drag after placing), not drag-from-panel.
- Build is unsigned/not notarized; see install notes.
