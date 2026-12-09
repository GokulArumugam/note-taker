use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

type Result<T> = std::result::Result<T, String>;

const MAX_NOTE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_DRAWING_BYTES: u64 = 24 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/*  Models                                                             */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct AppConfig {
    vault: Option<String>,
    theme: String,
    recent_vaults: Vec<String>,
    last_tabs: Vec<String>,
    last_active: Option<String>,
    editor_font_size: u32,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            vault: None,
            theme: "dark".into(),
            recent_vaults: vec![],
            last_tabs: vec![],
            last_active: None,
            editor_font_size: 15,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TreeNode {
    name: String,
    path: String,
    is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    children: Option<Vec<TreeNode>>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SearchHit {
    path: String,
    title: String,
    snippet: String,
    score: f64,
}

#[derive(Debug, Serialize)]
struct VaultStats {
    notes: usize,
    words: usize,
}

/* ------------------------------------------------------------------ */
/*  Path safety                                                        */
/* ------------------------------------------------------------------ */

fn expand_home(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(p)
}

fn migrate_storage(root: &Path) {
    let old = root.join(".cairn");
    let new = root.join(".notetaker");
    if old.exists() && !new.exists() {
        let _ = fs::rename(old, new);
    }
}

fn vault_root(vault: &str) -> Result<PathBuf> {
    let p = expand_home(vault);
    let canonical = p
        .canonicalize()
        .map_err(|e| format!("Vault not found: {e}"))?;
    if !canonical.is_dir() {
        return Err("Vault is not a folder".into());
    }
    migrate_storage(&canonical);
    Ok(canonical)
}

/// Join a frontend-supplied relative path to the vault, rejecting absolute
/// paths and any `..` / root components.
fn safe_join(root: &Path, rel: &str) -> Result<PathBuf> {
    if rel.contains('\0') {
        return Err("Invalid path".into());
    }
    let normalized = rel.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err("Absolute paths are not allowed".into());
    }
    let rel_path = Path::new(&normalized);
    if rel_path.is_absolute() {
        return Err("Absolute paths are not allowed".into());
    }
    for component in rel_path.components() {
        match component {
            Component::Normal(_) => {}
            _ => return Err("Path escapes the vault".into()),
        }
    }
    Ok(root.join(rel_path))
}

/// Verify that an existing path (or the parent of a new path) really lives
/// inside the vault, which also catches symlinks pointing outside.
fn assert_inside(root: &Path, path: &Path) -> Result<()> {
    if path.exists() {
        let canon = path.canonicalize().map_err(|e| e.to_string())?;
        if !canon.starts_with(root) {
            return Err("Path escapes the vault".into());
        }
    } else if let Some(parent) = path.parent() {
        if parent.exists() {
            let canon = parent.canonicalize().map_err(|e| e.to_string())?;
            if !canon.starts_with(root) {
                return Err("Path escapes the vault".into());
            }
        }
    }
    Ok(())
}

fn display_path(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/* ------------------------------------------------------------------ */
/*  Small fs helpers                                                   */
/* ------------------------------------------------------------------ */

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| "Path has no parent".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = parent.join(format!(
        ".{}.{}.notetaker-tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("note"),
        std::process::id()
    ));
    let result = (|| -> std::io::Result<()> {
        let mut file = File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)?;
        Ok(())
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

fn clean_name(name: &str, is_note: bool) -> Result<String> {
    let mut clean = name.trim().trim_matches('/').to_string();
    if clean.is_empty() {
        return Err("Name cannot be empty".into());
    }
    if clean == "." || clean == ".." {
        return Err("That name is reserved".into());
    }
    if clean.starts_with('.') {
        return Err("Names cannot start with a dot".into());
    }
    if clean
        .chars()
        .any(|c| c == '/' || c == '\\' || c == '\0' || c == ':')
    {
        return Err("Names cannot contain slashes or colons".into());
    }
    if clean.chars().any(|c| c.is_control()) {
        return Err("Names cannot contain control characters".into());
    }
    if is_note && !clean.to_lowercase().ends_with(".md") {
        clean.push_str(".md");
    }
    if clean.len() > 180 {
        return Err("That name is too long".into());
    }
    Ok(clean)
}

fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(name);
    let stem = p
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let ext = p
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for i in 2..10_000 {
        let next = dir.join(format!("{stem} {i}{ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem} copy{ext}"))
}

fn collect_notes_in(dir: &Path, prefix: &str, depth: usize, out: &mut Vec<(String, PathBuf)>) -> Result<()> {
    if depth > 24 {
        return Ok(());
    }
    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        if file_type.is_symlink() {
            continue;
        }
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if file_type.is_dir() {
            collect_notes_in(&path, &rel, depth + 1, out)?;
        } else if file_type.is_file() && name.to_lowercase().ends_with(".md") {
            out.push((rel, path));
        }
    }
    Ok(())
}

fn collect_notes(root: &Path) -> Result<Vec<(String, PathBuf)>> {
    let mut out = Vec::new();
    collect_notes_in(root, "", 0, &mut out)?;
    out.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    Ok(out)
}

fn build_tree(dir: &Path, prefix: &str) -> Result<Vec<TreeNode>> {
    let mut nodes = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return Ok(nodes),
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        if file_type.is_symlink() {
            continue;
        }
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if file_type.is_dir() {
            let children = build_tree(&entry.path(), &rel)?;
            nodes.push(TreeNode {
                name,
                path: rel,
                is_dir: true,
                children: Some(children),
            });
        } else if file_type.is_file() && name.to_lowercase().ends_with(".md") {
            nodes.push(TreeNode {
                name,
                path: rel,
                is_dir: false,
                children: None,
            });
        }
    }
    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(nodes)
}

/* ------------------------------------------------------------------ */
/*  Notes                                                              */
/* ------------------------------------------------------------------ */

fn read_note_at(root: &Path, rel: &str) -> Result<String> {
    let path = safe_join(root, rel)?;
    assert_inside(root, &path)?;
    let meta = fs::metadata(&path).map_err(|_| "Note not found".to_string())?;
    if !meta.is_file() {
        return Err("That path is a folder".into());
    }
    if meta.len() > MAX_NOTE_BYTES {
        return Err("Note is too large to open safely".into());
    }
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

fn write_note_at(root: &Path, rel: &str, content: &str) -> Result<()> {
    let path = safe_join(root, rel)?;
    assert_inside(root, &path)?;
    if path.is_dir() {
        return Err("Cannot write a note over a folder".into());
    }
    atomic_write(&path, content.as_bytes())
}

fn create_note_at(root: &Path, dir_rel: &str, name: &str) -> Result<String> {
    let dir = safe_join(root, dir_rel)?;
    assert_inside(root, &dir)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let clean = clean_name(name, true)?;
    let target = unique_path(&dir, &clean);
    assert_inside(root, &target)?;
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
    {
        Ok(_) => {}
        Err(e) => return Err(e.to_string()),
    }
    Ok(display_path(root, &target))
}

fn create_folder_at(root: &Path, dir_rel: &str, name: &str) -> Result<String> {
    let parent = safe_join(root, dir_rel)?;
    assert_inside(root, &parent)?;
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let clean = clean_name(name, false)?;
    let target = unique_path(&parent, &clean);
    assert_inside(root, &target)?;
    fs::create_dir(&target).map_err(|e| e.to_string())?;
    Ok(display_path(root, &target))
}

fn rename_entry_at(root: &Path, rel: &str, new_name: &str) -> Result<String> {
    let src = safe_join(root, rel)?;
    assert_inside(root, &src)?;
    if !src.exists() {
        return Err("That note or folder no longer exists".into());
    }
    let is_dir = src.is_dir();
    let clean = clean_name(new_name, !is_dir)?;
    let parent_rel = Path::new(rel)
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let parent = safe_join(root, &parent_rel)?;
    assert_inside(root, &parent)?;
    let dst = parent.join(&clean);
    assert_inside(root, &dst)?;
    if dst == src {
        return Ok(display_path(root, &src));
    }
    if dst.exists() {
        return Err("A note or folder with that name already exists".into());
    }

    let old_rel = display_path(root, &src);
    let new_rel = display_path(root, &dst);

    let moved_notes: Vec<String> = if is_dir {
        let mut notes = Vec::new();
        collect_notes_in(&src, &old_rel, 0, &mut notes)?;
        notes.into_iter().map(|(p, _)| p).collect()
    } else if old_rel.to_lowercase().ends_with(".md") {
        vec![old_rel.clone()]
    } else {
        vec![]
    };

    fs::rename(&src, &dst).map_err(|e| e.to_string())?;

    for old_note in moved_notes {
        if old_note == old_rel {
            move_drawing(root, &old_note, &new_rel);
        } else if let Some(suffix) = old_note.strip_prefix(&format!("{old_rel}/")) {
            move_drawing(root, &old_note, &format!("{new_rel}/{suffix}"));
        }
    }
    Ok(new_rel)
}

fn delete_entry_at(root: &Path, rel: &str) -> Result<()> {
    let target = safe_join(root, rel)?;
    assert_inside(root, &target)?;
    if !target.exists() {
        return Err("That note or folder no longer exists".into());
    }
    if target == root {
        return Err("Refusing to delete the vault".into());
    }
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "note".into());

    let removed_notes: Vec<String> = if target.is_dir() {
        let mut notes = Vec::new();
        collect_notes_in(&target, rel, 0, &mut notes)?;
        notes.into_iter().map(|(p, _)| p).collect()
    } else if rel.to_lowercase().ends_with(".md") {
        vec![display_path(root, &target)]
    } else {
        vec![]
    };

    let trash = root.join(".notetaker").join("trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut dest = trash.join(format!("{stamp}-{name}"));
    let mut n = 2;
    while dest.exists() {
        dest = trash.join(format!("{stamp}-{n}-{name}"));
        n += 1;
    }
    fs::rename(&target, &dest).map_err(|e| e.to_string())?;
    for note in removed_notes {
        let _ = fs::remove_file(drawing_path(root, &note));
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/*  Drawings                                                           */
/* ------------------------------------------------------------------ */

fn normalized_note_path(rel: &str) -> String {
    rel.replace('\\', "/").trim_start_matches('/').to_string()
}

fn drawing_path(root: &Path, note_rel: &str) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(normalized_note_path(note_rel).as_bytes());
    let hash = hex::encode(hasher.finalize());
    root.join(".notetaker")
        .join("drawings")
        .join(format!("{hash}.json"))
}

fn load_drawing_at(root: &Path, note_rel: &str) -> Result<Option<String>> {
    let path = drawing_path(root, note_rel);
    if !path.exists() {
        return Ok(None);
    }
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_DRAWING_BYTES {
        return Err("Drawing is too large".into());
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| e.to_string())
}

fn save_drawing_at(root: &Path, note_rel: &str, raw: &str) -> Result<()> {
    if raw.len() as u64 > MAX_DRAWING_BYTES {
        return Err("Drawing is too large".into());
    }
    serde_json::from_str::<Value>(raw).map_err(|_| "Drawing data is not valid JSON".to_string())?;
    let path = drawing_path(root, note_rel);
    atomic_write(&path, raw.as_bytes())
}

fn move_drawing(root: &Path, old_rel: &str, new_rel: &str) {
    let old = drawing_path(root, old_rel);
    if !old.exists() {
        return;
    }
    let new = drawing_path(root, new_rel);
    if let Some(parent) = new.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::rename(old, new);
}

/* ------------------------------------------------------------------ */
/*  Search & stats                                                     */
/* ------------------------------------------------------------------ */

fn make_snippet(content: &str, query: &str) -> String {
    let lower = content.to_lowercase();
    let q = query.to_lowercase();
    let chars: Vec<char> = content.chars().collect();
    let (start_char, end_char) = if let Some(byte_idx) = lower.find(&q) {
        let char_idx = content[..byte_idx].chars().count();
        (
            char_idx.saturating_sub(50),
            (char_idx + q.chars().count() + 90).min(chars.len()),
        )
    } else {
        (0, 140.min(chars.len()))
    };
    let snippet: String = chars[start_char..end_char].iter().collect();
    snippet.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn search_at(root: &Path, query: &str) -> Result<Vec<SearchHit>> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let mut hits = Vec::new();
    for (rel, path) in collect_notes(root)? {
        let title = Path::new(&rel)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let title_lower = title.to_lowercase();
        let path_lower = rel.to_lowercase();
        let meta = match fs::metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.len() > MAX_NOTE_BYTES {
            continue;
        }
        let content = match fs::read_to_string(&path) {
            Ok(c) => c,
            Err(_) => continue,
        };
        let content_lower = content.to_lowercase();
        let mut score = 0.0f64;
        if title_lower == q {
            score = 200.0;
        } else if title_lower.starts_with(&q) {
            score = 140.0;
        } else if title_lower.contains(&q) {
            score = 110.0;
        } else if path_lower.contains(&q) {
            score = 60.0;
        } else if content_lower.contains(&q) {
            score = 40.0;
        }
        if score == 0.0 {
            continue;
        }
        score += (40usize.saturating_sub(title.len()) as f64) * 0.5;
        hits.push(SearchHit {
            snippet: make_snippet(&content, query.trim()),
            title,
            path: rel,
            score,
        });
    }
    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.title.cmp(&b.title))
    });
    hits.truncate(30);
    Ok(hits)
}

fn stats_at(root: &Path) -> Result<VaultStats> {
    let notes = collect_notes(root)?;
    let mut words = 0usize;
    for (_, path) in &notes {
        if let Ok(meta) = fs::metadata(path) {
            if meta.len() > MAX_NOTE_BYTES {
                continue;
            }
        }
        if let Ok(content) = fs::read_to_string(path) {
            words += content.split_whitespace().count();
        }
    }
    Ok(VaultStats {
        notes: notes.len(),
        words,
    })
}

/* ------------------------------------------------------------------ */
/*  Config                                                             */
/* ------------------------------------------------------------------ */

fn merge_json(target: &mut Value, patch: Value) {
    match (target, patch) {
        (Value::Object(target_map), Value::Object(patch_map)) => {
            for (key, value) in patch_map {
                merge_json(target_map.entry(key).or_insert(Value::Null), value);
            }
        }
        (target, patch) => *target = patch,
    }
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("No config directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

fn read_config_from(app: &tauri::AppHandle) -> AppConfig {
    let Ok(path) = config_path(app) else {
        return AppConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return AppConfig::default();
    };
    let mut config: AppConfig = serde_json::from_str(&raw).unwrap_or_default();
    if config.theme != "light" {
        config.theme = "dark".into();
    }
    if let Some(vault) = &config.vault {
        if !expand_home(vault).is_dir() {
            config.vault = None;
            config.last_tabs.clear();
            config.last_active = None;
        }
    }
    config
}

fn write_config_to(app: &tauri::AppHandle, config: &AppConfig) -> Result<()> {
    let path = config_path(app)?;
    let raw = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    atomic_write(&path, raw.as_bytes())
}

fn update_config(app: &tauri::AppHandle, patch: Value) -> Result<AppConfig> {
    let path = config_path(app)?;
    let mut current: Value = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_else(|| json!({}));
    let patch_vault = patch
        .get("vault")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    merge_json(&mut current, patch);
    let mut config: AppConfig = serde_json::from_value(current).unwrap_or_default();
    if config.theme != "light" {
        config.theme = "dark".into();
    }
    if let Some(vault) = patch_vault {
        config.recent_vaults.retain(|v| v != &vault);
        config.recent_vaults.insert(0, vault);
        config.recent_vaults.truncate(8);
    }
    if let Some(vault) = &config.vault {
        config.recent_vaults.retain(|v| v != vault);
        config.recent_vaults.insert(0, vault.clone());
        config.recent_vaults.truncate(8);
    }
    write_config_to(app, &config)?;
    Ok(config)
}

/* ------------------------------------------------------------------ */
/*  Seed vault                                                         */
/* ------------------------------------------------------------------ */

const SEED_WELCOME: &str = r##"# Welcome to Note Taker

A quiet place to write and draw. Formatting stays out of the way: use the toolbar, not syntax.

## The loop

1. Write one idea in plain text.
2. Sketch it on the canvas beside you.
3. Close the note. It is already saved.

## Formatting

**Bold**, *italic*, bullet lists, numbered lists, links and real code blocks all live in the toolbar above the page.

```rust
fn main() {
    println!("notes + diagrams");
}
```

## Canvas

- **V** select, **P** pen, **T** text, **C** curved arrow
- **space**-drag to pan, **⌘scroll** to zoom
- open **Assets** for Kafka, Spark, Snowflake, Databricks, Airflow, Hive and more

Everything is a plain file on disk; the editor simply hides the formatting.
"##;

const SEED_DATA: &str = r##"# Data Platform Sketch

Events land in Kafka, Spark transforms them, Snowflake serves the analysts.

```sql
select customer_id, sum(amount) as revenue
from orders
where order_ts >= current_date - 7
group by customer_id;
```

The board on the right is a starter: replace the pieces with your real platform. Open **Assets** for icons of Spark, Kafka, Databricks, Snowflake, Airflow, Hive, databases, tables, queues and services.

[Airflow documentation](https://airflow.apache.org/docs/)
"##;

const SEED_AIRFLOW: &str = r##"# Airflow DAG

A daily batch job with retries and a data quality gate.

```python
from airflow import DAG
from airflow.operators.python import PythonOperator
from datetime import datetime

with DAG(
    "orders_daily",
    schedule="@daily",
    start_date=datetime(2026, 1, 1),
    catchup=False,
    retries=2,
) as dag:
    extract = PythonOperator(task_id="extract", python_callable=extract_orders)
    transform = PythonOperator(task_id="transform", python_callable=clean_orders)
    publish = PythonOperator(task_id="publish", python_callable=publish_marts)

    extract >> transform >> publish
```

## Checklist

- tasks are idempotent
- retries are explicit
- a quality gate runs before publishing
"##;

const SEED_LEARNING: &str = r##"# How I Learn

The goal is not to capture everything. It is to make one durable connection per session.

## The loop

1. **Encounter** — read, watch, listen.
2. **Reduce** — rewrite it in ten lines.
3. **Draw** — sketch the moving parts on the board.
4. **Retrieve** — close the note, say it aloud, then check.

> Understanding is a compression algorithm. If it does not get smaller, it did not happen.

## Rules

- One idea per note.
- Ten-line limit per source.
- Keep the drawing and the text together.
"##;

const SEED_RUST: &str = r##"# Rust Ownership

Ownership answers: *who frees this memory, and when?*

## The three rules

1. Every value has exactly one **owner**.
2. Only one owner at a time.
3. When the owner goes out of scope, the value is **dropped**.

```rust
fn main() {
    let name = String::from("Note Taker");
    let moved = name;          // ownership moves
    // println!("{name}");     // compile error
    println!("{moved}");
}
```

## Borrowing

A borrow is a temporary lens into a value. Many readers **or** one writer, never both.

- `&T` — shared, read-only, many allowed.
- `&mut T` — exclusive, one at a time.
"##;

const SEED_DRAWING: &str = r##"{"version":1,"camera":{"x":16,"y":52,"zoom":0.9},"elements":[
{"id":"p1","type":"text","x":30,"y":16,"w":380,"h":30,"text":"batch pipeline","fontSize":20,"style":{"stroke":"ink","fill":"transparent","strokeWidth":2,"opacity":1},"seed":3,"version":1},
{"id":"p2","type":"icon","assetId":"apachekafka","x":38,"y":132,"w":74,"h":74,"style":{"stroke":"ink","fill":"none","strokeWidth":2,"opacity":1},"seed":11,"version":1},
{"id":"p3","type":"text","x":44,"y":214,"w":90,"h":20,"text":"events","fontSize":13,"style":{"stroke":"muted","fill":"transparent","strokeWidth":2,"opacity":1},"seed":5,"version":1},
{"id":"p4","type":"arrow","x":118,"y":168,"w":76,"h":0,"points":[[118,168,0.65],[194,168,0.65]],"style":{"stroke":"muted","fill":"none","strokeWidth":2,"opacity":1},"seed":7,"version":1},
{"id":"p5","type":"icon","assetId":"apachespark","x":198,"y":132,"w":74,"h":74,"style":{"stroke":"ink","fill":"none","strokeWidth":2,"opacity":1},"seed":13,"version":1},
{"id":"p6","type":"text","x":196,"y":214,"w":100,"h":20,"text":"transform","fontSize":13,"style":{"stroke":"muted","fill":"transparent","strokeWidth":2,"opacity":1},"seed":17,"version":1},
{"id":"p7","type":"arrow","x":278,"y":168,"w":76,"h":0,"curve":[316,128,0.65],"points":[[278,168,0.65],[354,168,0.65]],"style":{"stroke":"muted","fill":"none","strokeWidth":2,"opacity":1},"seed":19,"version":1},
{"id":"p8","type":"icon","assetId":"snowflake","x":358,"y":132,"w":74,"h":74,"style":{"stroke":"ink","fill":"none","strokeWidth":2,"opacity":1},"seed":23,"version":1},
{"id":"p9","type":"text","x":368,"y":214,"w":80,"h":20,"text":"serve","fontSize":13,"style":{"stroke":"muted","fill":"transparent","strokeWidth":2,"opacity":1},"seed":29,"version":1},
{"id":"p10","type":"icon","assetId":"apacheairflow","x":38,"y":300,"w":62,"h":62,"style":{"stroke":"ink","fill":"none","strokeWidth":2,"opacity":1},"seed":31,"version":1},
{"id":"p11","type":"text","x":34,"y":370,"w":100,"h":20,"text":"orchestrates","fontSize":13,"style":{"stroke":"muted","fill":"transparent","strokeWidth":2,"opacity":1},"seed":37,"version":1},
{"id":"p12","type":"icon","assetId":"database","x":360,"y":300,"w":64,"h":64,"style":{"stroke":"ink","fill":"none","strokeWidth":2,"opacity":1},"seed":41,"version":1},
{"id":"p13","type":"text","x":350,"y":372,"w":110,"h":20,"text":"warehouse","fontSize":13,"style":{"stroke":"muted","fill":"transparent","strokeWidth":2,"opacity":1},"seed":43,"version":1},
{"id":"p14","type":"text","x":150,"y":322,"w":170,"h":20,"text":"batch · hourly","fontSize":13,"style":{"stroke":"muted","fill":"transparent","strokeWidth":2,"opacity":1},"seed":47,"version":1}
]}"##;

fn seed_vault(root: &Path) -> Result<()> {
    let cairn_dir = root.join(".notetaker");
    fs::create_dir_all(cairn_dir.join("drawings")).map_err(|e| e.to_string())?;
    fs::create_dir_all(cairn_dir.join("trash")).map_err(|e| e.to_string())?;
    let marker = cairn_dir.join(".seeded-v2");
    if marker.exists() {
        return Ok(());
    }
    let notes = [
        ("Welcome to Note Taker.md", SEED_WELCOME),
        ("Data Platform Sketch.md", SEED_DATA),
        ("Data/Airflow DAG.md", SEED_AIRFLOW),
        ("Learning/How I Learn.md", SEED_LEARNING),
        ("Learning/Rust Ownership.md", SEED_RUST),
    ];
    for (rel, content) in notes {
        if !root.join(rel).exists() {
            write_note_at(root, rel, content)?;
        }
    }
    if !drawing_path(root, "Data Platform Sketch.md").exists() {
        save_drawing_at(root, "Data Platform Sketch.md", SEED_DRAWING)?;
    }
    atomic_write(&marker, b"seeded\n")?;
    Ok(())
}

/* ------------------------------------------------------------------ */
/*  Tauri commands                                                     */
/* ------------------------------------------------------------------ */

#[tauri::command]
async fn get_config(app: tauri::AppHandle) -> Result<AppConfig> {
    Ok(read_config_from(&app))
}

#[tauri::command]
async fn set_config(app: tauri::AppHandle, patch: Value) -> Result<()> {
    update_config(&app, patch)?;
    Ok(())
}

#[tauri::command]
async fn pick_vault(app: tauri::AppHandle) -> Result<Option<String>> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Choose a folder to use as a Note Taker vault")
        .set_directory(home)
        .pick_folder()
        .await;
    match picked {
        Some(folder) => {
            let path = folder.path().to_string_lossy().to_string();
            update_config(
                &app,
                json!({"vault": path, "lastTabs": [], "lastActive": null}),
            )?;
            Ok(Some(path))
        }
        None => Ok(None),
    }
}

#[tauri::command]
async fn default_vault(app: tauri::AppHandle) -> Result<String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let dir = home.join("Note Taker Notes");
    if !dir.exists() {
        let old = home.join("Cairn Notes");
        if old.exists() {
            let _ = fs::rename(&old, &dir);
        }
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let root = vault_root(&dir.to_string_lossy())?;
    seed_vault(&root)?;
    let value = root.to_string_lossy().to_string();
    update_config(&app, json!({"vault": value}))?;
    Ok(value)
}

#[tauri::command]
async fn list_tree(vault: String) -> Result<Vec<TreeNode>> {
    let root = vault_root(&vault)?;
    build_tree(&root, "")
}

#[tauri::command]
async fn read_note(vault: String, path: String) -> Result<String> {
    let root = vault_root(&vault)?;
    read_note_at(&root, &path)
}

#[tauri::command]
async fn write_note(vault: String, path: String, content: String) -> Result<()> {
    let root = vault_root(&vault)?;
    write_note_at(&root, &path, &content)
}

#[tauri::command]
async fn create_note(vault: String, dir: String, name: String) -> Result<String> {
    let root = vault_root(&vault)?;
    create_note_at(&root, &dir, &name)
}

#[tauri::command]
async fn create_folder(vault: String, dir: String, name: String) -> Result<String> {
    let root = vault_root(&vault)?;
    create_folder_at(&root, &dir, &name)
}

#[tauri::command]
async fn rename_entry(vault: String, path: String, new_name: String) -> Result<String> {
    let root = vault_root(&vault)?;
    rename_entry_at(&root, &path, &new_name)
}

#[tauri::command]
async fn delete_entry(vault: String, path: String) -> Result<()> {
    let root = vault_root(&vault)?;
    delete_entry_at(&root, &path)
}

#[tauri::command]
async fn search_notes(vault: String, query: String) -> Result<Vec<SearchHit>> {
    let root = vault_root(&vault)?;
    search_at(&root, &query)
}

#[tauri::command]
async fn load_drawing(vault: String, note_path: String) -> Result<Option<String>> {
    let root = vault_root(&vault)?;
    load_drawing_at(&root, &note_path)
}

#[tauri::command]
async fn save_drawing(vault: String, note_path: String, json: String) -> Result<()> {
    let root = vault_root(&vault)?;
    save_drawing_at(&root, &note_path, &json)
}

#[tauri::command]
async fn vault_stats(vault: String) -> Result<VaultStats> {
    let root = vault_root(&vault)?;
    stats_at(&root)
}

#[tauri::command]
async fn save_png(suggested_name: String, bytes: Vec<u8>) -> Result<Option<String>> {
    let name = if suggested_name.to_lowercase().ends_with(".png") {
        suggested_name
    } else {
        format!("{suggested_name}.png")
    };
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Export sketch")
        .set_file_name(&name)
        .add_filter("PNG image", &["png"])
        .save_file()
        .await;
    if let Some(file) = picked {
        let path = file.path().to_path_buf();
        fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(Some(path.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn reveal_entry(vault: String, path: String) -> Result<()> {
    let root = vault_root(&vault)?;
    let target = if path.trim().is_empty() {
        root.clone()
    } else {
        safe_join(&root, &path)?
    };
    if !target.exists() {
        return Err("That item no longer exists".into());
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("open")
            .arg("-R")
            .arg(&target)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Finder could not reveal that item".into());
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = Command::new("xdg-open").arg(&target).spawn();
    }
    Ok(())
}

#[tauri::command]
async fn open_external(url: String) -> Result<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only web links can be opened".into());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = Command::new("xdg-open").arg(&url).spawn();
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/*  App                                                                */
/* ------------------------------------------------------------------ */

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_config,
            set_config,
            pick_vault,
            default_vault,
            list_tree,
            read_note,
            write_note,
            create_note,
            create_folder,
            rename_entry,
            delete_entry,
            search_notes,
            load_drawing,
            save_drawing,
            vault_stats,
            save_png,
            reveal_entry,
            open_external,
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                use tauri::ActivationPolicy;
                let _ = app.set_activation_policy(ActivationPolicy::Regular);
            }
            {
                use tauri::menu::{MenuBuilder, SubmenuBuilder};
                if let Ok(app_menu) = SubmenuBuilder::new(app, "Note Taker")
                    .about(None)
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()
                {
                    // Deliberately no Undo/Redo/Select-All menu items: those
                    // accelerators must reach CodeMirror and the canvas engine
                    // so history stays application-owned and context-aware.
                    if let Ok(edit_menu) = SubmenuBuilder::new(app, "Edit")
                        .cut()
                        .copy()
                        .paste()
                        .build()
                    {
                        // No Close item: ⌘W belongs to the active note tab.
                        if let Ok(window_menu) = SubmenuBuilder::new(app, "Window")
                            .minimize()
                            .maximize()
                            .build()
                        {
                            if let Ok(menu) = MenuBuilder::new(app)
                                .items(&[&app_menu, &edit_menu, &window_menu])
                                .build()
                            {
                                let _ = app.set_menu(menu);
                            }
                        }
                    }
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Note Taker");
}

/* ------------------------------------------------------------------ */
/*  Tests                                                              */
/* ------------------------------------------------------------------ */

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn root() -> (tempfile::TempDir, PathBuf) {
        let dir = tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap();
        (dir, path)
    }

    #[test]
    fn rejects_path_traversal() {
        let (_d, root) = root();
        assert!(safe_join(&root, "../etc/passwd").is_err());
        assert!(safe_join(&root, "/etc/passwd").is_err());
        assert!(safe_join(&root, "a/../../b").is_err());
        assert!(safe_join(&root, "Learning/notes.md").is_ok());
    }

    #[test]
    fn note_roundtrip_and_atomic_replace() {
        let (_d, root) = root();
        write_note_at(&root, "Learning/Rust.md", "# Rust\nborrow").unwrap();
        assert_eq!(read_note_at(&root, "Learning/Rust.md").unwrap(), "# Rust\nborrow");
        write_note_at(&root, "Learning/Rust.md", "replaced").unwrap();
        assert_eq!(read_note_at(&root, "Learning/Rust.md").unwrap(), "replaced");
        assert!(read_note_at(&root, "Learning/Missing.md").is_err());
    }

    #[test]
    fn creates_unique_notes_and_folders() {
        let (_d, root) = root();
        let a = create_note_at(&root, "Learning", "Untitled").unwrap();
        let b = create_note_at(&root, "Learning", "Untitled").unwrap();
        assert_eq!(a, "Learning/Untitled.md");
        assert_eq!(b, "Learning/Untitled 2.md");
        let folder = create_folder_at(&root, "", "Sketches").unwrap();
        assert_eq!(folder, "Sketches");
        assert!(root.join("Sketches").is_dir());
    }

    #[test]
    fn rename_migrates_drawing() {
        let (_d, root) = root();
        write_note_at(&root, "Sketches/A.md", "note").unwrap();
        save_drawing_at(&root, "Sketches/A.md", r#"{"version":1,"elements":[],"camera":null}"#).unwrap();
        let old_drawing = drawing_path(&root, "Sketches/A.md");
        assert!(old_drawing.exists());
        let next = rename_entry_at(&root, "Sketches/A.md", "B").unwrap();
        assert_eq!(next, "Sketches/B.md");
        assert!(root.join("Sketches/B.md").exists());
        assert!(!old_drawing.exists());
        assert!(drawing_path(&root, "Sketches/B.md").exists());
    }

    #[test]
    fn rename_folder_migrates_all_drawings() {
        let (_d, root) = root();
        write_note_at(&root, "Old/A.md", "a").unwrap();
        write_note_at(&root, "Old/Sub/B.md", "b").unwrap();
        save_drawing_at(&root, "Old/A.md", r#"{"version":1,"elements":[]}"#).unwrap();
        save_drawing_at(&root, "Old/Sub/B.md", r#"{"version":1,"elements":[]}"#).unwrap();
        rename_entry_at(&root, "Old", "New").unwrap();
        assert!(drawing_path(&root, "New/A.md").exists());
        assert!(drawing_path(&root, "New/Sub/B.md").exists());
        assert!(!drawing_path(&root, "Old/A.md").exists());
    }

    #[test]
    fn delete_moves_to_trash() {
        let (_d, root) = root();
        write_note_at(&root, "Doomed.md", "bye").unwrap();
        save_drawing_at(&root, "Doomed.md", r#"{"version":1,"elements":[]}"#).unwrap();
        delete_entry_at(&root, "Doomed.md").unwrap();
        assert!(!root.join("Doomed.md").exists());
        assert!(!drawing_path(&root, "Doomed.md").exists());
        let trash = root.join(".notetaker/trash");
        let count = fs::read_dir(trash).unwrap().count();
        assert_eq!(count, 1);
    }

    #[test]
    fn tree_is_sorted_and_hides_dotfiles() {
        let (_d, root) = root();
        write_note_at(&root, "b.md", "b").unwrap();
        write_note_at(&root, "A/a.md", "a").unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian/app.json"), "{}").unwrap();
        let tree = build_tree(&root, "").unwrap();
        assert_eq!(tree[0].name, "A");
        assert!(tree[0].is_dir);
        assert_eq!(tree[1].name, "b.md");
        assert_eq!(tree[0].children.as_ref().unwrap()[0].path, "A/a.md");
    }

    #[test]
    fn search_scores_titles_and_content() {
        let (_d, root) = root();
        write_note_at(&root, "Ownership.md", "Memory is freed by the owner.").unwrap();
        write_note_at(&root, "Other.md", "A note that mentions ownership briefly.").unwrap();
        let hits = search_at(&root, "ownership").unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].path, "Ownership.md");
        assert!(hits[0].score > hits[1].score);
        assert!(hits[1].snippet.to_lowercase().contains("ownership"));
    }

    #[test]
    fn empty_query_returns_no_hits() {
        let (_d, root) = root();
        write_note_at(&root, "A.md", "x").unwrap();
        assert!(search_at(&root, "  ").unwrap().is_empty());
    }

    #[test]
    fn stats_count_notes_and_words() {
        let (_d, root) = root();
        write_note_at(&root, "A.md", "one two three").unwrap();
        write_note_at(&root, "B.md", "four five").unwrap();
        let stats = stats_at(&root).unwrap();
        assert_eq!(stats.notes, 2);
        assert_eq!(stats.words, 5);
    }

    #[test]
    fn seed_is_idempotent_and_drawing_is_valid() {
        let (_d, root) = root();
        seed_vault(&root).unwrap();
        seed_vault(&root).unwrap();
        assert!(root.join("Learning/Rust Ownership.md").exists());
        let drawing = load_drawing_at(&root, "Data Platform Sketch.md")
            .unwrap()
            .expect("seed drawing");
        let value: Value = serde_json::from_str(&drawing).unwrap();
        assert_eq!(value["elements"].as_array().unwrap().len(), 14);
        let tree = build_tree(&root, "").unwrap();
        assert_eq!(tree.len(), 4);
    }

    #[test]
    fn migrates_legacy_storage_folder() {
        let (_d, root) = root();
        fs::create_dir_all(root.join(".cairn/drawings")).unwrap();
        fs::write(root.join(".cairn/drawings/x.json"), "{}").unwrap();
        migrate_storage(&root);
        assert!(!root.join(".cairn").exists());
        assert!(root.join(".notetaker/drawings/x.json").exists());
        // second run is harmless
        migrate_storage(&root);
        assert!(root.join(".notetaker/drawings/x.json").exists());
    }

    #[test]
    fn drawing_roundtrip_and_validation() {
        let (_d, root) = root();
        save_drawing_at(&root, "A.md", r#"{"version":1,"elements":[]}"#).unwrap();
        assert!(load_drawing_at(&root, "A.md").unwrap().is_some());
        assert!(save_drawing_at(&root, "A.md", "not json").is_err());
        assert!(load_drawing_at(&root, "B.md").unwrap().is_none());
    }

    #[test]
    #[ignore]
    fn perf_smoke() {
        use std::time::Instant;
        let (_d, root) = root();
        let content = format!("# perf\n{}", "the quick brown fox jumps over the lazy dog. ".repeat(1200));

        let t = Instant::now();
        for _ in 0..100 {
            write_note_at(&root, "Perf.md", &content).unwrap();
        }
        println!(
            "atomic_write 54KB x100: {:.1}ms total, {:.2}ms avg",
            t.elapsed().as_secs_f64() * 1000.0,
            t.elapsed().as_secs_f64() * 10.0
        );

        let t = Instant::now();
        for i in 0..600 {
            write_note_at(&root, &format!("Perf/N{i}.md"), "alpha beta gamma delta epsilon").unwrap();
        }
        println!("create 600 notes: {:.1}ms", t.elapsed().as_secs_f64() * 1000.0);

        let t = Instant::now();
        let tree = build_tree(&root, "").unwrap();
        println!("list_tree (605 notes): {:.2}ms ({} roots)", t.elapsed().as_secs_f64() * 1000.0, tree.len());

        let t = Instant::now();
        let hits = search_at(&root, "gamma").unwrap();
        println!("search 606 files: {:.1}ms ({} hits returned)", t.elapsed().as_secs_f64() * 1000.0, hits.len());

        let t = Instant::now();
        let stats = stats_at(&root).unwrap();
        println!("stats 606 files: {:.1}ms ({} words)", t.elapsed().as_secs_f64() * 1000.0, stats.words);

        let t = Instant::now();
        for _ in 0..100 {
            let _ = read_note_at(&root, "Perf.md").unwrap();
        }
        println!("read 54KB x100: {:.1}ms total", t.elapsed().as_secs_f64() * 1000.0);
    }

    #[test]
    fn config_patch_merges_without_wiping() {
        let mut base = json!({"vault": "/tmp/v", "theme": "dark", "recentVaults": []});
        merge_json(&mut base, json!({"theme": "light"}));
        assert_eq!(base["vault"], "/tmp/v");
        assert_eq!(base["theme"], "light");
        merge_json(&mut base, json!({"recentVaults": ["/a"]}));
        assert_eq!(base["recentVaults"][0], "/a");
    }
}
