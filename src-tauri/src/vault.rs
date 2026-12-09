use serde::Serialize;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::drawing::{move_drawing, remove_drawing, save_drawing_at};
use crate::error::AppResult;
use sha2::{Digest, Sha256};

pub const MAX_NOTE_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_IMAGE_BYTES: u64 = 16 * 1024 * 1024;
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeNode>>,
}

/* ------------------------------------------------------------------ */
/*  Path safety                                                        */
/* ------------------------------------------------------------------ */

pub fn expand_home(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(p)
}

pub fn migrate_storage(root: &Path) {
    let old = root.join(".cairn");
    let new = root.join(".notetaker");
    if old.exists() && !new.exists() {
        let _ = fs::rename(old, new);
    }
}

pub fn vault_root(vault: &str) -> AppResult<PathBuf> {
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
pub fn safe_join(root: &Path, rel: &str) -> AppResult<PathBuf> {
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
pub fn assert_inside(root: &Path, path: &Path) -> AppResult<()> {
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

pub fn display_path(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/* ------------------------------------------------------------------ */
/*  Atomic I/O & naming                                                */
/* ------------------------------------------------------------------ */

pub fn atomic_write(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| "Path has no parent".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = parent.join(format!(
        ".{}.{}.{}.notetaker-tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("note"),
        std::process::id(),
        seq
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

pub fn clean_name(name: &str, is_note: bool) -> AppResult<String> {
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

/* ------------------------------------------------------------------ */
/*  Traversal & tree                                                   */
/* ------------------------------------------------------------------ */

pub fn collect_notes_in(
    dir: &Path,
    prefix: &str,
    depth: usize,
    out: &mut Vec<(String, PathBuf)>,
) -> AppResult<()> {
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

pub fn collect_notes(root: &Path) -> AppResult<Vec<(String, PathBuf)>> {
    let mut out = Vec::new();
    collect_notes_in(root, "", 0, &mut out)?;
    out.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    Ok(out)
}

pub fn build_tree(dir: &Path, prefix: &str) -> AppResult<Vec<TreeNode>> {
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
/*  Note & folder CRUD                                                 */
/* ------------------------------------------------------------------ */

pub fn read_note_at(root: &Path, rel: &str) -> AppResult<String> {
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

pub fn write_note_at(root: &Path, rel: &str, content: &str) -> AppResult<()> {
    let path = safe_join(root, rel)?;
    assert_inside(root, &path)?;
    if path.is_dir() {
        return Err("Cannot write a note over a folder".into());
    }
    atomic_write(&path, content.as_bytes())
}

pub fn create_note_at(root: &Path, dir_rel: &str, name: &str) -> AppResult<String> {
    let dir = safe_join(root, dir_rel)?;
    assert_inside(root, &dir)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let clean = clean_name(name, true)?;
    let target = unique_path(&dir, &clean);
    assert_inside(root, &target)?;
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| e.to_string())?;
    Ok(display_path(root, &target))
}

pub fn create_folder_at(root: &Path, dir_rel: &str, name: &str) -> AppResult<String> {
    let parent = safe_join(root, dir_rel)?;
    assert_inside(root, &parent)?;
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let clean = clean_name(name, false)?;
    let target = unique_path(&parent, &clean);
    assert_inside(root, &target)?;
    fs::create_dir(&target).map_err(|e| e.to_string())?;
    Ok(display_path(root, &target))
}

pub fn rename_entry_at(root: &Path, rel: &str, new_name: &str) -> AppResult<String> {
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

pub fn delete_entry_at(root: &Path, rel: &str) -> AppResult<()> {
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
        remove_drawing(root, &note);
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/*  Image assets                                                       */
/* ------------------------------------------------------------------ */

fn sanitize_image_ext(ext: &str) -> &'static str {
    match ext.trim().trim_start_matches('.').to_lowercase().as_str() {
        "jpg" | "jpeg" => "jpg",
        "webp" => "webp",
        "gif" => "gif",
        "svg" => "svg",
        _ => "png",
    }
}

fn mime_for_ext(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        _ => "image/png",
    }
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn save_image_at(root: &Path, bytes: &[u8], ext: &str) -> AppResult<String> {
    if bytes.is_empty() {
        return Err("Image is empty".into());
    }
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("Image is too large (max 16 MB)".into());
    }
    let clean_ext = sanitize_image_ext(ext);
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let hash = hex::encode(hasher.finalize());
    let rel = format!(".notetaker/assets/{}.{clean_ext}", &hash[..16]);
    let target = safe_join(root, &rel)?;
    assert_inside(root, &target)?;
    if !target.exists() {
        atomic_write(&target, bytes)?;
    }
    Ok(rel)
}

pub fn read_image_data_url(root: &Path, rel: &str) -> AppResult<String> {
    let target = safe_join(root, rel)?;
    assert_inside(root, &target)?;
    let meta = fs::metadata(&target).map_err(|_| "Image not found".to_string())?;
    if !meta.is_file() {
        return Err("Image path is not a file".into());
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("Image is too large".into());
    }
    let bytes = fs::read(&target).map_err(|e| e.to_string())?;
    let mime = mime_for_ext(&target);
    Ok(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

/* ------------------------------------------------------------------ */
/*  Starter vault seeding                                              */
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

pub fn seed_vault(root: &Path) -> AppResult<()> {
    let dir = root.join(".notetaker");
    fs::create_dir_all(dir.join("drawings")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("trash")).map_err(|e| e.to_string())?;
    let marker = dir.join(".seeded-v2");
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
    if !crate::drawing::drawing_path(root, "Data Platform Sketch.md").exists() {
        save_drawing_at(root, "Data Platform Sketch.md", SEED_DRAWING)?;
    }
    atomic_write(&marker, b"seeded\n")?;
    Ok(())
}
