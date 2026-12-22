use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppResult;
use crate::vault::atomic_write;

pub const MAX_DRAWING_BYTES: u64 = 24 * 1024 * 1024;

pub fn normalized_note_path(rel: &str) -> String {
    rel.replace('\\', "/").trim_start_matches('/').to_string()
}

pub fn drawing_path(root: &Path, note_rel: &str) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(normalized_note_path(note_rel).as_bytes());
    let hash = hex::encode(hasher.finalize());
    root.join(".notetaker")
        .join("drawings")
        .join(format!("{hash}.json"))
}

pub fn load_drawing_at(root: &Path, note_rel: &str) -> AppResult<Option<String>> {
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

pub fn save_drawing_at(root: &Path, note_rel: &str, raw: &str) -> AppResult<()> {
    if raw.len() as u64 > MAX_DRAWING_BYTES {
        return Err("Drawing is too large".into());
    }
    serde_json::from_str::<Value>(raw)
        .map_err(|_| "Drawing data is not valid JSON".to_string())?;
    let path = drawing_path(root, note_rel);
    atomic_write(&path, raw.as_bytes())
}

pub fn move_drawing(root: &Path, old_rel: &str, new_rel: &str) {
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

/// Keep a trashed note's drawing in `trash-drawings/<trash entry>/` so moving
/// both files back restores the note completely.
pub fn trash_drawing(root: &Path, note_rel: &str, trash_name: &str) {
    let src = drawing_path(root, note_rel);
    let Some(file) = src.file_name().filter(|_| src.exists()) else {
        return;
    };
    let dir = root.join(".notetaker").join("trash-drawings").join(trash_name);
    if fs::create_dir_all(&dir).is_ok() {
        let _ = fs::rename(&src, dir.join(file));
    }
}
