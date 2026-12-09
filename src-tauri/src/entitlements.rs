use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::AppResult;

/// Subscription tiers designed for local-first operation.
/// Core note-taking, diagramming, search, and local exports remain free forever.
/// Pro unlocks future premium capabilities (encrypted sync, history, custom packs, PDF export).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlanTier {
    Free,
    Pro,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureFlags {
    pub local_vault: bool,
    pub diagram_board: bool,
    pub png_export: bool,
    pub cloud_sync: bool,
    pub version_history: bool,
    pub custom_icon_packs: bool,
    pub pdf_export: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntitlementStatus {
    pub tier: PlanTier,
    pub label: String,
    pub active: bool,
    pub license_hint: Option<String>,
    pub features: FeatureFlags,
}

const LICENSE_SALT: &str = "notetaker-pro-v2-offline-check";

fn license_checksum(payload: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(LICENSE_SALT.as_bytes());
    hasher.update(b":");
    hasher.update(payload.as_bytes());
    hex::encode(hasher.finalize())[..8].to_uppercase()
}

/// Generate a valid offline-verifiable Pro key (for testing & local provisioning).
#[allow(dead_code)]
pub fn issue_pro_key(payload: &str) -> String {
    let clean = payload.trim().to_uppercase();
    let check = license_checksum(&clean);
    format!("NT-PRO-{clean}-{check}")
}

/// Validate format `NT-PRO-<PAYLOAD>-<CHECKSUM8>` without any network dependency.
/// Replace or extend with Ed25519 signature verification when payment provider goes live.
pub fn validate_license_key(raw: &str) -> AppResult<String> {
    let key = raw.trim().to_uppercase();
    let rest = key
        .strip_prefix("NT-PRO-")
        .ok_or_else(|| "License key must start with NT-PRO-".to_string())?;
    let (payload, sig) = rest
        .rsplit_once('-')
        .ok_or_else(|| "Invalid license key format".to_string())?;
    if payload.len() < 4 || sig.len() != 8 {
        return Err("Invalid license key format".into());
    }
    if license_checksum(payload) != sig {
        return Err("License key could not be verified".into());
    }
    Ok(key)
}

pub fn evaluate(license_key: Option<&str>) -> EntitlementStatus {
    if let Some(raw) = license_key {
        if let Ok(valid) = validate_license_key(raw) {
            let tail = valid.chars().rev().take(4).collect::<String>().chars().rev().collect::<String>();
            return EntitlementStatus {
                tier: PlanTier::Pro,
                label: "Pro".into(),
                active: true,
                license_hint: Some(format!("NT-PRO-••••-{tail}")),
                features: FeatureFlags {
                    local_vault: true,
                    diagram_board: true,
                    png_export: true,
                    cloud_sync: true,
                    version_history: true,
                    custom_icon_packs: true,
                    pdf_export: true,
                },
            };
        }
    }

    EntitlementStatus {
        tier: PlanTier::Free,
        label: "Free · Local".into(),
        active: true,
        license_hint: None,
        features: FeatureFlags {
            local_vault: true,
            diagram_board: true,
            png_export: true,
            cloud_sync: false,
            version_history: false,
            custom_icon_packs: false,
            pdf_export: false,
        },
    }
}
