use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

use crate::error::AppResult;
use crate::vault::{atomic_write, expand_home};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppConfig {
    pub vault: Option<String>,
    pub theme: String,
    pub recent_vaults: Vec<String>,
    pub last_tabs: Vec<String>,
    pub last_active: Option<String>,
    pub editor_font_size: u32,
    pub editor_font_family: String,
    pub split_ratio: f64,
    pub license_key: Option<String>,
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
            editor_font_family: "sans".into(),
            split_ratio: 0.46,
            license_key: None,
        }
    }
}

pub fn merge_json(target: &mut Value, patch: Value) {
    match (target, patch) {
        (Value::Object(target_map), Value::Object(patch_map)) => {
            for (key, value) in patch_map {
                merge_json(target_map.entry(key).or_insert(Value::Null), value);
            }
        }
        (target, patch) => *target = patch,
    }
}

fn normalize_config(config: &mut AppConfig) {
    if config.theme != "light" {
        config.theme = "dark".into();
    }
    if config.editor_font_family != "mono" {
        config.editor_font_family = "sans".into();
    }
    config.editor_font_size = config.editor_font_size.clamp(12, 24);
    config.split_ratio = config.split_ratio.clamp(0.24, 0.72);
}

pub fn config_path(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("No config directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

pub fn read_config(app: &tauri::AppHandle) -> AppConfig {
    let Ok(path) = config_path(app) else {
        return AppConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return AppConfig::default();
    };
    let mut config: AppConfig = serde_json::from_str(&raw).unwrap_or_default();
    normalize_config(&mut config);
    if let Some(vault) = &config.vault {
        if !expand_home(vault).is_dir() {
            config.vault = None;
            config.last_tabs.clear();
            config.last_active = None;
        }
    }
    config
}

pub fn write_config(app: &tauri::AppHandle, config: &AppConfig) -> AppResult<()> {
    let path = config_path(app)?;
    let raw = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    atomic_write(&path, raw.as_bytes())
}

pub fn update_config(app: &tauri::AppHandle, patch: Value) -> AppResult<AppConfig> {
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
    normalize_config(&mut config);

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

    write_config(app, &config)?;
    Ok(config)
}
