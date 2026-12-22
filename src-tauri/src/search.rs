use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::SystemTime;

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
    /// Modified time and size when read from disk; `None` forces a re-read.
    stamp: Option<Stamp>,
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
            stamp: None,
        }
    }
}

type Stamp = (SystemTime, u64);

fn stamp_of(meta: &fs::Metadata) -> Option<Stamp> {
    meta.modified().ok().map(|m| (m, meta.len()))
}

#[derive(Default)]
struct VaultEntry {
    notes: HashMap<String, IndexedNote>,
    stale: bool,
}

/// In-memory vault index kept synchronized with note mutations.
/// When the vault may have changed on disk it is marked stale, and the next
/// lookup re-reads only the files whose modified time or size changed.
#[derive(Default)]
pub struct VaultIndex {
    vaults: RwLock<HashMap<PathBuf, VaultEntry>>,
}

impl VaultIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Bring `notes` in line with the disk. Returns how many files were read.
    fn sync_notes(root: &Path, notes: &mut HashMap<String, IndexedNote>) -> AppResult<usize> {
        let on_disk = collect_notes(root)?;
        let mut seen = HashSet::with_capacity(on_disk.len());
        let mut reads = 0;
        for (rel, path) in on_disk {
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            if meta.len() > MAX_NOTE_BYTES {
                continue;
            }
            let stamp = stamp_of(&meta);
            let unchanged = stamp.is_some() && notes.get(&rel).is_some_and(|n| n.stamp == stamp);
            if !unchanged {
                let Ok(content) = fs::read_to_string(&path) else {
                    continue;
                };
                reads += 1;
                let mut note = IndexedNote::new(&rel, content);
                note.stamp = stamp;
                notes.insert(rel.clone(), note);
            }
            seen.insert(rel);
        }
        notes.retain(|rel, _| seen.contains(rel));
        Ok(reads)
    }

    fn ensure_loaded(&self, root: &Path) -> AppResult<()> {
        {
            let guard = self.vaults.read().map_err(|_| "Index lock poisoned".to_string())?;
            if guard.get(root).is_some_and(|v| !v.stale) {
                return Ok(());
            }
        }
        // Hold the write lock while syncing so a concurrent save cannot be lost.
        let mut guard = self.vaults.write().map_err(|_| "Index lock poisoned".to_string())?;
        if guard.get(root).is_some_and(|v| !v.stale) {
            return Ok(());
        }
        let mut entry = guard.remove(root).unwrap_or_default();
        Self::sync_notes(root, &mut entry.notes)?;
        entry.stale = false;
        guard.insert(root.to_path_buf(), entry);
        Ok(())
    }

    /// Re-check the disk on the next lookup, keeping everything still valid.
    pub fn mark_stale(&self, root: &Path) {
        if let Ok(mut guard) = self.vaults.write() {
            if let Some(entry) = guard.get_mut(root) {
                entry.stale = true;
            }
        }
    }

    pub fn upsert(&self, root: &Path, rel: &str, content: &str) {
        if let Ok(mut guard) = self.vaults.write() {
            if let Some(entry) = guard.get_mut(root) {
                entry
                    .notes
                    .insert(rel.to_string(), IndexedNote::new(rel, content.to_string()));
            }
        }
    }

    pub fn remove_prefix(&self, root: &Path, rel: &str) {
        if let Ok(mut guard) = self.vaults.write() {
            if let Some(entry) = guard.get_mut(root) {
                let prefix = format!("{rel}/");
                entry.notes.retain(|k, _| k != rel && !k.starts_with(&prefix));
            }
        }
    }

    pub fn rename_prefix(&self, root: &Path, old_rel: &str, new_rel: &str) {
        if let Ok(mut guard) = self.vaults.write() {
            if let Some(entry) = guard.get_mut(root) {
                let map = &mut entry.notes;
                let prefix = format!("{old_rel}/");
                let moved: Vec<String> = map
                    .keys()
                    .filter(|k| k.as_str() == old_rel || k.starts_with(&prefix))
                    .cloned()
                    .collect();
                for old_k in moved {
                    let Some(old) = map.remove(&old_k) else {
                        continue;
                    };
                    let next_k = format!("{new_rel}{}", &old_k[old_rel.len()..]);
                    let mut note = IndexedNote::new(&next_k, old.content);
                    note.stamp = old.stamp;
                    map.insert(next_k, note);
                }
            }
        }
    }

    pub fn search(&self, root: &Path, query: &str) -> AppResult<Vec<SearchHit>> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return Ok(vec![]);
        }
        self.ensure_loaded(root)?;
        let guard = self.vaults.read().map_err(|_| "Index lock poisoned".to_string())?;
        let Some(map) = guard.get(root).map(|v| &v.notes) else {
            return Ok(vec![]);
        };
        Ok(score_notes(map, &q))
    }

    pub fn stats(&self, root: &Path) -> AppResult<VaultStats> {
        self.ensure_loaded(root)?;
        let guard = self.vaults.read().map_err(|_| "Index lock poisoned".to_string())?;
        let Some(map) = guard.get(root).map(|v| &v.notes) else {
            return Ok(VaultStats { notes: 0, words: 0 });
        };
        let words = map.values().map(|n| n.words).sum();
        Ok(VaultStats {
            notes: map.len(),
            words,
        })
    }
}

fn score_notes(map: &HashMap<String, IndexedNote>, q: &str) -> Vec<SearchHit> {
    let mut ranked: Vec<(f64, &String, &IndexedNote)> = Vec::new();
    for (rel, note) in map {
        let base = if note.title_lower == q {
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
            continue;
        };
        let score = base + (40usize.saturating_sub(note.title.len()) as f64) * 0.5;
        ranked.push((score, rel, note));
    }
    ranked.sort_by(|a, b| {
        b.0.total_cmp(&a.0)
            .then_with(|| a.2.title.cmp(&b.2.title))
            .then_with(|| a.1.cmp(b.1))
    });
    // Snippets are the expensive part, so build them only for visible hits.
    ranked.truncate(30);
    ranked
        .into_iter()
        .map(|(score, rel, note)| SearchHit {
            snippet: make_snippet(&note.content, &note.content_lower, q),
            title: note.title.clone(),
            path: rel.clone(),
            score,
        })
        .collect()
}

fn make_snippet(content: &str, content_lower: &str, q_lower: &str) -> String {
    let (skip, take) = match content_lower.find(q_lower) {
        Some(byte_idx) => {
            let at = content_lower[..byte_idx].chars().count();
            let skip = at.saturating_sub(50);
            (skip, at - skip + q_lower.chars().count() + 90)
        }
        None => (0, 140),
    };
    let snippet: String = content.chars().skip(skip).take(take).collect();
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

#[cfg(test)]
impl VaultIndex {
    /// Sync now and report how many files had to be read.
    pub fn sync_reads(&self, root: &Path) -> usize {
        let mut guard = self.vaults.write().unwrap();
        let entry = guard.entry(root.to_path_buf()).or_default();
        entry.stale = false;
        Self::sync_notes(root, &mut entry.notes).unwrap()
    }
}
