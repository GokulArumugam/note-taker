//! Reading and saving notes without losing changes made by other apps.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;

use crate::error::AppResult;
use crate::vault::{
    assert_inside, atomic_write, display_path, read_note_at, safe_join, unique_path,
};

/// Note text plus a fingerprint of the exact bytes on disk.
#[derive(Debug, Serialize)]
pub struct NoteFile {
    pub content: String,
    pub version: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub version: String,
    /// Where the other app's text was kept when both sides had changed.
    pub conflict_copy: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct KnownNote {
    pub path: String,
    pub version: String,
}

/// A note that changed outside the app; `file` is `None` if it was removed.
#[derive(Debug, Serialize)]
pub struct ChangedNote {
    pub path: String,
    pub file: Option<NoteFile>,
}

pub fn version_of(bytes: &[u8]) -> String {
    hex::encode(&Sha256::digest(bytes)[..12])
}

pub fn load_note(root: &Path, rel: &str) -> AppResult<NoteFile> {
    let content = read_note_at(root, rel)?;
    let version = version_of(content.as_bytes());
    Ok(NoteFile { content, version })
}

/// Save `content`. `base` is the version the editor started from: if the file
/// has changed since then, its current text is first kept in a conflict copy.
pub fn save_note(
    root: &Path,
    rel: &str,
    content: &str,
    base: Option<&str>,
) -> AppResult<SaveResult> {
    let path = safe_join(root, rel)?;
    assert_inside(root, &path)?;
    if path.is_dir() {
        return Err("Cannot write a note over a folder".into());
    }
    let version = version_of(content.as_bytes());
    let mut conflict_copy = None;
    if let Ok(current) = fs::read(&path) {
        if current == content.as_bytes() {
            return Ok(SaveResult { version, conflict_copy });
        }
        if base.is_some_and(|b| b != version_of(&current)) {
            let parent = path.parent().unwrap_or(root);
            let stem = path.file_stem().unwrap_or_default().to_string_lossy();
            let ext = path.extension().unwrap_or_default().to_string_lossy();
            let copy = unique_path(parent, &format!("{stem} (conflict copy).{ext}"));
            atomic_write(&copy, &current)?;
            conflict_copy = Some(display_path(root, &copy));
        }
    }
    atomic_write(&path, content.as_bytes())?;
    Ok(SaveResult { version, conflict_copy })
}

pub fn changed_notes(root: &Path, known: Vec<KnownNote>) -> Vec<ChangedNote> {
    known
        .into_iter()
        .filter_map(|note| {
            let exists = safe_join(root, &note.path).ok()?.exists();
            if !exists {
                return Some(ChangedNote { path: note.path, file: None });
            }
            let file = load_note(root, &note.path).ok()?;
            (file.version != note.version).then_some(ChangedNote {
                path: note.path,
                file: Some(file),
            })
        })
        .collect()
}
