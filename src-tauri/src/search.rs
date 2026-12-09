use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use crate::error::AppResult;
use crate::vault::{collect_notes, MAX_NOTE_BYTES};

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Serialize, Clone, Copy)]
pub struct VaultStats {
    pub notes: usize,
    pub words: usize,
}

#[derive(Debug, Clone)]
struct IndexedNote {
    title: String,
    title_lower: String,
    path_lower: String,
    content: String,
    content_lower: String,
    words: usize,
}

impl IndexedNote {
    fn new(rel: &str, content: String) -> Self {
        let title = Path::new(rel)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let words = content.split_whitespace().count();
        let title_lower = title.to_lowercase();
        let path_lower = rel.to_lowercase();
        let content_lower = content.to_lowercase();
        Self {
            title,
            title_lower,
            path_lower,
            content,
            content_lower,
            words,
        }
    }
}

/// In-memory vault index kept synchronized with note mutations.
/// Turns O(N disk reads) search and stats into sub-millisecond memory lookups.
#[derive(Default)]
pub struct VaultIndex {
    vaults: RwLock<HashMap<PathBuf, HashMap<String, IndexedNote>>>,
}

impl VaultIndex {
    pub fn new() -> Self {
        Self::default()
    }

    fn build_vault(root: &Path) -> AppResult<HashMap<String, IndexedNote>> {
        let mut map = HashMap::new();
        for (rel, path) in collect_notes(root)? {
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            if meta.len() > MAX_NOTE_BYTES {
                continue;
            }
            if let Ok(content) = fs::read_to_string(&path) {
                map.insert(rel.clone(), IndexedNote::new(&rel, content));
            }
        }
        Ok(map)
    }

    fn ensure_loaded(&self, root: &Path) -> AppResult<()> {
        {
            let guard = self.vaults.read().map_err(|_| "Index lock poisoned".to_string())?;
            if guard.contains_key(root) {
                return Ok(());
            }
        }
        let built = Self::build_vault(root)?;
        let mut guard = self.vaults.write().map_err(|_| "Index lock poisoned".to_string())?;
        guard.entry(root.to_path_buf()).or_insert(built);
        Ok(())
    }

    pub fn invalidate(&self, root: &Path) {
        if let Ok(mut guard) = self.vaults.write() {
            guard.remove(root);
        }
    }

    pub fn upsert(&self, root: &Path, rel: &str, content: &str) {
        if let Ok(mut guard) = self.vaults.write() {
            if let Some(map) = guard.get_mut(root) {
                map.insert(rel.to_string(), IndexedNote::new(rel, content.to_string()));
            }
        }
    }

    pub fn remove_prefix(&self, root: &Path, rel: &str) {
        if let Ok(mut guard) = self.vaults.write() {
            if let Some(map) = guard.get_mut(root) {
                let prefix = format!("{rel}/");
                map.retain(|k, _| k != rel && !k.starts_with(&prefix));
            }
        }
    }

    pub fn rename_prefix(&self, root: &Path, old_rel: &str, new_rel: &str) {
        if let Ok(mut guard) = self.vaults.write() {
            if let Some(map) = guard.get_mut(root) {
                let prefix = format!("{old_rel}/");
                let moved: Vec<(String, String)> = map
                    .iter()
                    .filter(|(k, _)| k.as_str() == old_rel || k.starts_with(&prefix))
                    .map(|(k, v)| (k.clone(), v.content.clone()))
                    .collect();
                for (old_k, content) in moved {
                    map.remove(&old_k);
                    let next_k = if old_k == old_rel {
                        new_rel.to_string()
                    } else {
                        format!("{new_rel}{}", &old_k[old_rel.len()..])
                    };
                    map.insert(next_k.clone(), IndexedNote::new(&next_k, content));
                }
            }
        }
    }

    pub fn search(&self, root: &Path, query: &str) -> AppResult<Vec<SearchHit>> {
        let trimmed = query.trim();
        let q = trimmed.to_lowercase();
        if q.is_empty() {
            return Ok(vec![]);
        }
        self.ensure_loaded(root)?;
        let guard = self.vaults.read().map_err(|_| "Index lock poisoned".to_string())?;
        let Some(map) = guard.get(root) else {
            return Ok(vec![]);
        };
        Ok(score_notes(map, trimmed, &q))
    }

    pub fn stats(&self, root: &Path) -> AppResult<VaultStats> {
        self.ensure_loaded(root)?;
        let guard = self.vaults.read().map_err(|_| "Index lock poisoned".to_string())?;
        let Some(map) = guard.get(root) else {
            return Ok(VaultStats { notes: 0, words: 0 });
        };
        let words = map.values().map(|n| n.words).sum();
        Ok(VaultStats {
            notes: map.len(),
            words,
        })
    }
}

fn score_notes(
    map: &HashMap<String, IndexedNote>,
    raw_query: &str,
    q: &str,
) -> Vec<SearchHit> {
    let mut hits = Vec::new();
    for (rel, note) in map {
        let mut score = if note.title_lower == q {
            200.0
        } else if note.title_lower.starts_with(q) {
            140.0
        } else if note.title_lower.contains(q) {
            110.0
        } else if note.path_lower.contains(q) {
            60.0
        } else if note.content_lower.contains(q) {
            40.0
        } else {
            0.0
        };
        if score == 0.0 {
            continue;
        }
        score += (40usize.saturating_sub(note.title.len()) as f64) * 0.5;
        hits.push(SearchHit {
            snippet: make_snippet(&note.content, &note.content_lower, raw_query, q),
            title: note.title.clone(),
            path: rel.clone(),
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
    hits
}

fn make_snippet(content: &str, content_lower: &str, _raw_query: &str, q_lower: &str) -> String {
    let chars: Vec<char> = content.chars().collect();
    let (start_char, end_char) = if let Some(byte_idx) = content_lower.find(q_lower) {
        let char_idx = content_lower[..byte_idx].chars().count().min(chars.len());
        (
            char_idx.saturating_sub(50),
            (char_idx + q_lower.chars().count() + 90).min(chars.len()),
        )
    } else {
        (0, 140.min(chars.len()))
    };
    let snippet: String = chars[start_char..end_char].iter().collect();
    snippet.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Direct uncached search helper (useful for standalone tests).
#[cfg(test)]
pub fn search_at(root: &Path, query: &str) -> AppResult<Vec<SearchHit>> {
    let idx = VaultIndex::new();
    idx.search(root, query)
}

#[cfg(test)]
pub fn stats_at(root: &Path) -> AppResult<VaultStats> {
    let idx = VaultIndex::new();
    idx.stats(root)
}
