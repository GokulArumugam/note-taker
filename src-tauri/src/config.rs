use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

use crate::error::AppResult;
use crate::vault::{atomic_write, expand_home};

/// Updates read, merge and rewrite the file, so they must not overlap.
static CONFIG_LOCK: Mutex<()> = Mutex::new(());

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

/// Settings as the interface sees them.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigView {
    #[serde(flatten)]
    pub config: AppConfig,
    /// Last vault, when it cannot be found right now.
    pub missing_vault: Option<String>,
}

/// The stored vault is only hidden, never erased: an external drive may simply
/// be unplugged today.
pub fn view_config(mut config: AppConfig) -> ConfigView {
    normalize_config(&mut config);
    let missing_vault = config
        .vault
        .take_if(|vault| !expand_home(vault).is_dir());
    if missing_vault.is_some() {
        config.last_tabs.clear();
        config.last_active = None;
    }
    config.recent_vaults.retain(|v| expand_home(v).is_dir());
    ConfigView {
        config,
        missing_vault,
    }
}

pub fn read_config(app: &tauri::AppHandle) -> ConfigView {
    let Ok(path) = config_path(app) else {
        return ConfigView::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return ConfigView::default();
    };
    view_config(serde_json::from_str(&raw).unwrap_or_default())
}

pub fn write_config(app: &tauri::AppHandle, config: &AppConfig) -> AppResult<()> {
    let path = config_path(app)?;
    let raw = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    atomic_write(&path, raw.as_bytes())
}

pub fn update_config(app: &tauri::AppHandle, patch: Value) -> AppResult<AppConfig> {
    let _guard = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = config_path(app)?;
    let mut current = match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_else(|_| {
            // Keep a damaged file for inspection rather than silently replacing it.
            let _ = fs::copy(&path, path.with_extension("json.damaged"));
            json!({})
        }),
        Err(_) => json!({}),
    };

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
