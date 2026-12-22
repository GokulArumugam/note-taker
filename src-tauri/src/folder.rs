//! Opening a folder as a vault: validation, safety limits and a first scan.

use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};

use crate::error::AppResult;
use crate::vault::{describe_io, migrate_storage, scan_tree, expand_home, TreeNode};

/// Everything the interface needs to show a freshly opened folder.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub path: String,
    pub name: String,
    pub tree: Vec<TreeNode>,
    pub notes: usize,
    /// Visible files that are not Markdown, so an "empty" folder can be explained.
    pub other_files: usize,
    pub writable: bool,
}

/// Folders that hold far more than notes. Opening one would scan the whole
/// disk and trigger a permission prompt for every protected location.
fn is_too_broad(path: &Path, home: Option<&Path>) -> bool {
    const SYSTEM: [&str; 9] = [
        "/", "/Users", "/Volumes", "/Applications", "/Library", "/System", "/private", "/usr",
        "/opt",
    ];
    if SYSTEM.iter().any(|s| path == Path::new(s)) || path.starts_with("/System/Library") {
        return true;
    }
    home.is_some_and(|h| path == h || path == h.join("Library"))
}

fn is_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".notetaker-probe-{}", std::process::id()));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Resolve and validate a folder without changing any app state, so a failed
/// open always leaves the current vault as it was.
pub fn open_folder(raw: &str, home: Option<&Path>) -> AppResult<VaultInfo> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err("Choose a folder first".into());
    }
    let requested = expand_home(raw);
    let shown = requested.display();
    let root: PathBuf = requested
        .canonicalize()
        .map_err(|e| describe_io(&e, &format!("“{shown}”")))?;
    if !root.is_dir() {
        return Err(format!("“{shown}” is a file, not a folder"));
    }
    let home = home.and_then(|h| h.canonicalize().ok());
    if is_too_broad(&root, home.as_deref()) {
        return Err(format!(
            "“{shown}” holds more than notes. Choose or create a folder inside it"
        ));
    }
    migrate_storage(&root);
    let scan = scan_tree(&root)?;
    Ok(VaultInfo {
        name: root
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "Vault".into()),
        path: root.to_string_lossy().to_string(),
        writable: is_writable(&root),
        tree: scan.tree,
        notes: scan.notes,
        other_files: scan.other_files,
    })
}
