use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::process::Command;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, State};

use crate::config::{read_config, update_config, ConfigView};
use crate::drawing::{load_drawing_at, save_drawing_at};
use crate::error::AppResult;
use crate::folder::{open_folder, VaultInfo};
use crate::notes::{changed_notes, load_note, save_note, ChangedNote, KnownNote, NoteFile, SaveResult};
use crate::search::{SearchHit, VaultIndex, VaultStats};
use crate::vault::{
    create_folder_at, create_note_at, delete_entry_at, describe_io, expand_home, read_image_at,
    rename_entry_at, safe_join, save_image_at, scan_tree, seed_vault, vault_root, TreeNode,
};

pub struct AppState {
    pub index: VaultIndex,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            index: VaultIndex::new(),
        }
    }
}

#[tauri::command]
pub async fn get_config(app: tauri::AppHandle) -> AppResult<ConfigView> {
    Ok(read_config(&app))
}

#[tauri::command]
pub async fn set_config(app: tauri::AppHandle, patch: Value) -> AppResult<()> {
    update_config(&app, patch)?;
    Ok(())
}

/// Ask for a folder. Nothing changes until `open_vault` accepts it.
#[tauri::command]
pub async fn pick_folder(
    app: tauri::AppHandle,
    start: Option<String>,
) -> AppResult<Option<String>> {
    let start = start
        .and_then(|s| expand_home(&s).parent().map(|p| p.to_path_buf()))
        .filter(|p| p.is_dir())
        .or_else(|| app.path().home_dir().ok());
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Open a folder of notes")
        .set_can_create_directories(true);
    if let Some(start) = start {
        dialog = dialog.set_directory(start);
    }
    let picked = dialog.pick_folder().await;
    Ok(picked.map(|folder| folder.path().to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn open_vault(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<VaultInfo> {
    let info = open_folder(&path, app.path().home_dir().ok().as_deref())?;
    state.index.mark_stale(Path::new(&info.path));
    let current = read_config(&app).config.vault;
    let patch = if current.as_deref() == Some(info.path.as_str()) {
        json!({ "vault": info.path })
    } else {
        json!({ "vault": info.path, "lastTabs": [], "lastActive": null })
    };
    update_config(&app, patch)?;
    Ok(info)
}

/// Path of the starter vault, created and seeded on first use.
#[tauri::command]
pub async fn default_vault(app: tauri::AppHandle) -> AppResult<String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let dir = home.join("Note Taker Notes");
    if !dir.exists() {
        let old = home.join("Cairn Notes");
        if old.exists() {
            let _ = fs::rename(&old, &dir);
        }
    }
    fs::create_dir_all(&dir).map_err(|e| describe_io(&e, "The starter folder"))?;
    let root = vault_root(&dir.to_string_lossy())?;
    seed_vault(&root)?;
    Ok(root.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn list_tree(
    vault: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<TreeNode>> {
    let root = vault_root(&vault)?;
    // Files may have changed outside the app; the next lookup re-reads only those
    state.index.mark_stale(&root);
    Ok(scan_tree(&root)?.tree)
}

#[tauri::command]
pub async fn read_note(vault: String, path: String) -> AppResult<NoteFile> {
    let root = vault_root(&vault)?;
    load_note(&root, &path)
}

/// Which open notes were edited or removed by another app since we read them.
#[tauri::command]
pub async fn check_notes(vault: String, notes: Vec<KnownNote>) -> AppResult<Vec<ChangedNote>> {
    let root = vault_root(&vault)?;
    Ok(changed_notes(&root, notes))
}

#[tauri::command]
pub async fn write_note(
    vault: String,
    path: String,
    content: String,
    base: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<SaveResult> {
    let root = vault_root(&vault)?;
    let result = save_note(&root, &path, &content, base.as_deref())?;
    state.index.upsert(&root, &path, &content);
    if result.conflict_copy.is_some() {
        state.index.mark_stale(&root);
    }
    Ok(result)
}

#[tauri::command]
pub async fn create_note(
    vault: String,
    dir: String,
    name: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    let root = vault_root(&vault)?;
    let rel = create_note_at(&root, &dir, &name)?;
    state.index.upsert(&root, &rel, "");
    Ok(rel)
}

#[tauri::command]
pub async fn create_folder(vault: String, dir: String, name: String) -> AppResult<String> {
    let root = vault_root(&vault)?;
    create_folder_at(&root, &dir, &name)
}

#[tauri::command]
pub async fn rename_entry(
    vault: String,
    path: String,
    new_name: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    let root = vault_root(&vault)?;
    let next = rename_entry_at(&root, &path, &new_name)?;
    state.index.rename_prefix(&root, &path, &next);
    Ok(next)
}

#[tauri::command]
pub async fn delete_entry(
    vault: String,
    path: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let root = vault_root(&vault)?;
    delete_entry_at(&root, &path)?;
    state.index.remove_prefix(&root, &path);
    Ok(())
}

#[tauri::command]
pub async fn search_notes(
    vault: String,
    query: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<SearchHit>> {
    let root = vault_root(&vault)?;
    state.index.search(&root, &query)
}

#[tauri::command]
pub async fn load_drawing(vault: String, note_path: String) -> AppResult<Option<String>> {
    let root = vault_root(&vault)?;
    load_drawing_at(&root, &note_path)
}

#[tauri::command]
pub async fn save_drawing(vault: String, note_path: String, json: String) -> AppResult<()> {
    let root = vault_root(&vault)?;
    save_drawing_at(&root, &note_path, &json)
}

#[tauri::command]
pub async fn vault_stats(
    vault: String,
    state: State<'_, AppState>,
) -> AppResult<VaultStats> {
    let root = vault_root(&vault)?;
    state.index.stats(&root)
}

/// Bytes sent as the raw IPC body. Tauri falls back to a JSON number array
/// when its custom protocol is unavailable, so accept both.
fn body_bytes(request: &Request<'_>) -> AppResult<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(value) => {
            serde_json::from_value(value.clone()).map_err(|_| "Expected binary data".into())
        }
    }
}

/// Text arguments travel percent-encoded in headers beside a raw body.
fn header_text(request: &Request<'_>, name: &str) -> AppResult<String> {
    let raw = request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("Missing {name}"))?;
    percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .map(|s| s.into_owned())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_image(request: Request<'_>) -> AppResult<String> {
    let root = vault_root(&header_text(&request, "x-vault")?)?;
    let ext = header_text(&request, "x-ext")?;
    save_image_at(&root, &body_bytes(&request)?, &ext)
}

#[tauri::command]
pub async fn read_image(vault: String, note: String, path: String) -> AppResult<Response> {
    let root = vault_root(&vault)?;
    read_image_at(&root, &note, &path).map(Response::new)
}

#[tauri::command]
pub async fn save_png(request: Request<'_>) -> AppResult<Option<String>> {
    let suggested_name = header_text(&request, "x-name")?;
    let bytes = body_bytes(&request)?;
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
pub async fn reveal_entry(vault: String, path: String) -> AppResult<()> {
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
pub async fn open_external(url: String) -> AppResult<()> {
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:")) {
        return Err("Only web or email links can be opened".into());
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
