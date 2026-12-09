use serde_json::{json, Value};
use std::fs;
use std::process::Command;
use tauri::{Manager, State};

use crate::config::{read_config, update_config, AppConfig};
use crate::drawing::{load_drawing_at, save_drawing_at};
use crate::entitlements::{self, EntitlementStatus};
use crate::error::AppResult;
use crate::search::{SearchHit, VaultIndex, VaultStats};
use crate::vault::{
    build_tree, create_folder_at, create_note_at, delete_entry_at, read_image_data_url,
    read_note_at, rename_entry_at, safe_join, save_image_at, seed_vault, vault_root,
    write_note_at, TreeNode,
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
pub async fn get_config(app: tauri::AppHandle) -> AppResult<AppConfig> {
    Ok(read_config(&app))
}

#[tauri::command]
pub async fn set_config(app: tauri::AppHandle, patch: Value) -> AppResult<()> {
    update_config(&app, patch)?;
    Ok(())
}

#[tauri::command]
pub async fn get_entitlements(app: tauri::AppHandle) -> AppResult<EntitlementStatus> {
    let cfg = read_config(&app);
    Ok(entitlements::evaluate(cfg.license_key.as_deref()))
}

#[tauri::command]
pub async fn activate_license(
    app: tauri::AppHandle,
    key: String,
) -> AppResult<EntitlementStatus> {
    let valid = entitlements::validate_license_key(&key)?;
    update_config(&app, json!({ "licenseKey": valid }))?;
    Ok(entitlements::evaluate(Some(&valid)))
}

#[tauri::command]
pub async fn deactivate_license(app: tauri::AppHandle) -> AppResult<EntitlementStatus> {
    update_config(&app, json!({ "licenseKey": null }))?;
    Ok(entitlements::evaluate(None))
}

#[tauri::command]
pub async fn pick_vault(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Option<String>> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Choose a folder to use as a Note Taker vault")
        .set_directory(home)
        .pick_folder()
        .await;
    match picked {
        Some(folder) => {
            let path = folder.path().to_string_lossy().to_string();
            if let Ok(root) = vault_root(&path) {
                state.index.invalidate(&root);
            }
            update_config(
                &app,
                json!({ "vault": path, "lastTabs": [], "lastActive": null }),
            )?;
            Ok(Some(path))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn default_vault(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> AppResult<String> {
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
    state.index.invalidate(&root);
    let value = root.to_string_lossy().to_string();
    update_config(&app, json!({ "vault": value }))?;
    Ok(value)
}

#[tauri::command]
pub async fn list_tree(
    vault: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<TreeNode>> {
    let root = vault_root(&vault)?;
    // Refresh index lazily if external edits changed the vault
    state.index.invalidate(&root);
    build_tree(&root, "")
}

#[tauri::command]
pub async fn read_note(vault: String, path: String) -> AppResult<String> {
    let root = vault_root(&vault)?;
    read_note_at(&root, &path)
}

#[tauri::command]
pub async fn write_note(
    vault: String,
    path: String,
    content: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let root = vault_root(&vault)?;
    write_note_at(&root, &path, &content)?;
    state.index.upsert(&root, &path, &content);
    Ok(())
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

#[tauri::command]
pub async fn save_image(vault: String, bytes: Vec<u8>, ext: String) -> AppResult<String> {
    let root = vault_root(&vault)?;
    save_image_at(&root, &bytes, &ext)
}

#[tauri::command]
pub async fn read_image(vault: String, path: String) -> AppResult<String> {
    let root = vault_root(&vault)?;
    read_image_data_url(&root, &path)
}

#[tauri::command]
pub async fn save_png(suggested_name: String, bytes: Vec<u8>) -> AppResult<Option<String>> {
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
