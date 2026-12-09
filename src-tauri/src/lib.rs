mod commands;
mod config;
mod drawing;
mod entitlements;
mod error;
mod search;
mod vault;

use commands::AppState;

fn setup_menu(app: &tauri::App) {
    use tauri::menu::{MenuBuilder, SubmenuBuilder};
    let Ok(app_menu) = SubmenuBuilder::new(app, "Note Taker")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()
    else {
        return;
    };

    // Deliberately omit Undo/Redo/Select-All so those accelerators flow
    // straight into Tiptap and the CanvasEngine context-aware histories.
    let Ok(edit_menu) = SubmenuBuilder::new(app, "Edit")
        .cut()
        .copy()
        .paste()
        .build()
    else {
        return;
    };

    // Omit Close so ⌘W closes the active note tab rather than the window.
    let Ok(window_menu) = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .build()
    else {
        return;
    };

    if let Ok(menu) = MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu, &window_menu])
        .build()
    {
        let _ = app.set_menu(menu);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::set_config,
            commands::get_entitlements,
            commands::activate_license,
            commands::deactivate_license,
            commands::pick_vault,
            commands::default_vault,
            commands::list_tree,
            commands::read_note,
            commands::write_note,
            commands::create_note,
            commands::create_folder,
            commands::rename_entry,
            commands::delete_entry,
            commands::search_notes,
            commands::load_drawing,
            commands::save_drawing,
            commands::vault_stats,
            commands::save_image,
            commands::read_image,
            commands::save_png,
            commands::reveal_entry,
            commands::open_external,
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                use tauri::ActivationPolicy;
                let _ = app.set_activation_policy(ActivationPolicy::Regular);
            }
            setup_menu(app);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Note Taker");
}

#[cfg(test)]
mod tests {
    use super::config::merge_json;
    use super::drawing::{drawing_path, load_drawing_at, save_drawing_at};
    use super::entitlements::{evaluate, issue_pro_key, validate_license_key, PlanTier};
    use super::search::{search_at, stats_at, VaultIndex};
    use super::vault::{
        build_tree, create_folder_at, create_note_at, delete_entry_at, migrate_storage,
        read_image_data_url, read_note_at, rename_entry_at, safe_join, save_image_at, seed_vault,
        write_note_at,
    };
    use serde_json::{json, Value};
    use std::fs;
    use std::path::PathBuf;
    use tempfile::tempdir;

    fn root() -> (tempfile::TempDir, PathBuf) {
        let dir = tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap();
        (dir, path)
    }

    #[test]
    fn rejects_path_traversal() {
        let (_d, root) = root();
        assert!(safe_join(&root, "../etc/passwd").is_err());
        assert!(safe_join(&root, "/etc/passwd").is_err());
        assert!(safe_join(&root, "a/../../b").is_err());
        assert!(safe_join(&root, "Learning/notes.md").is_ok());
    }

    #[test]
    fn note_roundtrip_and_atomic_replace() {
        let (_d, root) = root();
        write_note_at(&root, "Learning/Rust.md", "# Rust\nborrow").unwrap();
        assert_eq!(read_note_at(&root, "Learning/Rust.md").unwrap(), "# Rust\nborrow");
        write_note_at(&root, "Learning/Rust.md", "replaced").unwrap();
        assert_eq!(read_note_at(&root, "Learning/Rust.md").unwrap(), "replaced");
        assert!(read_note_at(&root, "Learning/Missing.md").is_err());
    }

    #[test]
    fn creates_unique_notes_and_folders() {
        let (_d, root) = root();
        let a = create_note_at(&root, "Learning", "Untitled").unwrap();
        let b = create_note_at(&root, "Learning", "Untitled").unwrap();
        assert_eq!(a, "Learning/Untitled.md");
        assert_eq!(b, "Learning/Untitled 2.md");
        let folder = create_folder_at(&root, "", "Sketches").unwrap();
        assert_eq!(folder, "Sketches");
        assert!(root.join("Sketches").is_dir());
    }

    #[test]
    fn rename_migrates_drawing() {
        let (_d, root) = root();
        write_note_at(&root, "Sketches/A.md", "note").unwrap();
        save_drawing_at(&root, "Sketches/A.md", r#"{"version":1,"elements":[],"camera":null}"#)
            .unwrap();
        let old_drawing = drawing_path(&root, "Sketches/A.md");
        assert!(old_drawing.exists());
        let next = rename_entry_at(&root, "Sketches/A.md", "B").unwrap();
        assert_eq!(next, "Sketches/B.md");
        assert!(root.join("Sketches/B.md").exists());
        assert!(!old_drawing.exists());
        assert!(drawing_path(&root, "Sketches/B.md").exists());
    }

    #[test]
    fn rename_folder_migrates_all_drawings() {
        let (_d, root) = root();
        write_note_at(&root, "Old/A.md", "a").unwrap();
        write_note_at(&root, "Old/Sub/B.md", "b").unwrap();
        save_drawing_at(&root, "Old/A.md", r#"{"version":1,"elements":[]}"#).unwrap();
        save_drawing_at(&root, "Old/Sub/B.md", r#"{"version":1,"elements":[]}"#).unwrap();
        rename_entry_at(&root, "Old", "New").unwrap();
        assert!(drawing_path(&root, "New/A.md").exists());
        assert!(drawing_path(&root, "New/Sub/B.md").exists());
        assert!(!drawing_path(&root, "Old/A.md").exists());
    }

    #[test]
    fn delete_moves_to_trash() {
        let (_d, root) = root();
        write_note_at(&root, "Doomed.md", "bye").unwrap();
        save_drawing_at(&root, "Doomed.md", r#"{"version":1,"elements":[]}"#).unwrap();
        delete_entry_at(&root, "Doomed.md").unwrap();
        assert!(!root.join("Doomed.md").exists());
        assert!(!drawing_path(&root, "Doomed.md").exists());
        let trash = root.join(".notetaker/trash");
        let count = fs::read_dir(trash).unwrap().count();
        assert_eq!(count, 1);
    }

    #[test]
    fn tree_is_sorted_and_hides_dotfiles() {
        let (_d, root) = root();
        write_note_at(&root, "b.md", "b").unwrap();
        write_note_at(&root, "A/a.md", "a").unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian/app.json"), "{}").unwrap();
        let tree = build_tree(&root, "").unwrap();
        assert_eq!(tree[0].name, "A");
        assert!(tree[0].is_dir);
        assert_eq!(tree[1].name, "b.md");
        assert_eq!(tree[0].children.as_ref().unwrap()[0].path, "A/a.md");
    }

    #[test]
    fn search_scores_titles_and_content() {
        let (_d, root) = root();
        write_note_at(&root, "Ownership.md", "Memory is freed by the owner.").unwrap();
        write_note_at(&root, "Other.md", "A note that mentions ownership briefly.").unwrap();
        let hits = search_at(&root, "ownership").unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].path, "Ownership.md");
        assert!(hits[0].score > hits[1].score);
        assert!(hits[1].snippet.to_lowercase().contains("ownership"));
    }

    #[test]
    fn index_stays_consistent_across_mutations() {
        let (_d, root) = root();
        write_note_at(&root, "Alpha.md", "first draft kafka").unwrap();
        let idx = VaultIndex::new();
        assert_eq!(idx.search(&root, "kafka").unwrap().len(), 1);
        assert_eq!(idx.stats(&root).unwrap().words, 3);

        // upsert edit
        idx.upsert(&root, "Alpha.md", "second draft spark snowflake");
        assert!(idx.search(&root, "kafka").unwrap().is_empty());
        assert_eq!(idx.search(&root, "snowflake").unwrap().len(), 1);
        assert_eq!(idx.stats(&root).unwrap().words, 4);

        // rename
        idx.rename_prefix(&root, "Alpha.md", "Beta.md");
        let hits = idx.search(&root, "snowflake").unwrap();
        assert_eq!(hits[0].path, "Beta.md");

        // remove
        idx.remove_prefix(&root, "Beta.md");
        assert_eq!(idx.stats(&root).unwrap().notes, 0);
    }

    #[test]
    fn empty_query_returns_no_hits() {
        let (_d, root) = root();
        write_note_at(&root, "A.md", "x").unwrap();
        assert!(search_at(&root, "  ").unwrap().is_empty());
    }

    #[test]
    fn stats_count_notes_and_words() {
        let (_d, root) = root();
        write_note_at(&root, "A.md", "one two three").unwrap();
        write_note_at(&root, "B.md", "four five").unwrap();
        let stats = stats_at(&root).unwrap();
        assert_eq!(stats.notes, 2);
        assert_eq!(stats.words, 5);
    }

    #[test]
    fn seed_is_idempotent_and_drawing_is_valid() {
        let (_d, root) = root();
        seed_vault(&root).unwrap();
        seed_vault(&root).unwrap();
        assert!(root.join("Learning/Rust Ownership.md").exists());
        let drawing = load_drawing_at(&root, "Data Platform Sketch.md")
            .unwrap()
            .expect("seed drawing");
        let value: Value = serde_json::from_str(&drawing).unwrap();
        assert_eq!(value["elements"].as_array().unwrap().len(), 14);
        let tree = build_tree(&root, "").unwrap();
        assert_eq!(tree.len(), 4);
    }

    #[test]
    fn migrates_legacy_storage_folder() {
        let (_d, root) = root();
        fs::create_dir_all(root.join(".cairn/drawings")).unwrap();
        fs::write(root.join(".cairn/drawings/x.json"), "{}").unwrap();
        migrate_storage(&root);
        assert!(!root.join(".cairn").exists());
        assert!(root.join(".notetaker/drawings/x.json").exists());
        migrate_storage(&root);
        assert!(root.join(".notetaker/drawings/x.json").exists());
    }

    #[test]
    fn drawing_roundtrip_and_validation() {
        let (_d, root) = root();
        save_drawing_at(&root, "A.md", r#"{"version":1,"elements":[]}"#).unwrap();
        assert!(load_drawing_at(&root, "A.md").unwrap().is_some());
        assert!(save_drawing_at(&root, "A.md", "not json").is_err());
        assert!(load_drawing_at(&root, "B.md").unwrap().is_none());
    }

    #[test]
    fn entitlements_validate_offline_license_keys() {
        let free = evaluate(None);
        assert_eq!(free.tier, PlanTier::Free);
        assert!(free.features.local_vault);
        assert!(!free.features.cloud_sync);

        let key = issue_pro_key("GOKUL2026");
        assert!(validate_license_key(&key).is_ok());
        let pro = evaluate(Some(&key));
        assert_eq!(pro.tier, PlanTier::Pro);
        assert!(pro.features.cloud_sync);
        assert!(pro.license_hint.is_some());

        assert!(validate_license_key("NT-PRO-FAKE-00000000").is_err());
        assert_eq!(evaluate(Some("NT-PRO-FAKE-00000000")).tier, PlanTier::Free);
    }

    #[test]
    fn image_asset_roundtrip_and_dedup() {
        let (_d, root) = root();
        let bytes = b"\x89PNG\r\n\x1a\nhello-image";
        let p1 = save_image_at(&root, bytes, "png").unwrap();
        let p2 = save_image_at(&root, bytes, "png").unwrap();
        assert_eq!(p1, p2);
        assert!(p1.starts_with(".notetaker/assets/"));
        let data_url = read_image_data_url(&root, &p1).unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));
        assert!(read_image_data_url(&root, "../escape.png").is_err());
    }

    #[test]
    fn config_patch_merges_without_wiping() {
        let mut base = json!({"vault": "/tmp/v", "theme": "dark", "recentVaults": []});
        merge_json(&mut base, json!({"theme": "light"}));
        assert_eq!(base["vault"], "/tmp/v");
        assert_eq!(base["theme"], "light");
        merge_json(&mut base, json!({"recentVaults": ["/a"]}));
        assert_eq!(base["recentVaults"][0], "/a");
    }

    #[test]
    #[ignore]
    fn perf_smoke() {
        use std::time::Instant;
        let (_d, root) = root();
        let content = format!(
            "# perf\n{}",
            "the quick brown fox jumps over the lazy dog. ".repeat(1200)
        );

        let t = Instant::now();
        for _ in 0..100 {
            write_note_at(&root, "Perf.md", &content).unwrap();
        }
        println!(
            "atomic_write 54KB x100: {:.1}ms total, {:.2}ms avg",
            t.elapsed().as_secs_f64() * 1000.0,
            t.elapsed().as_secs_f64() * 10.0
        );

        let t = Instant::now();
        for i in 0..600 {
            write_note_at(
                &root,
                &format!("Perf/N{i}.md"),
                "alpha beta gamma delta epsilon",
            )
            .unwrap();
        }
        println!("create 600 notes: {:.1}ms", t.elapsed().as_secs_f64() * 1000.0);

        let t = Instant::now();
        let tree = build_tree(&root, "").unwrap();
        println!(
            "list_tree (605 notes): {:.2}ms ({} roots)",
            t.elapsed().as_secs_f64() * 1000.0,
            tree.len()
        );

        let idx = VaultIndex::new();
        let t = Instant::now();
        let hits = idx.search(&root, "gamma").unwrap();
        println!(
            "cold indexed search 606 files: {:.2}ms ({} hits)",
            t.elapsed().as_secs_f64() * 1000.0,
            hits.len()
        );

        let t = Instant::now();
        for _ in 0..100 {
            let _ = idx.search(&root, "gamma").unwrap();
        }
        println!(
            "warm indexed search 606 files x100: {:.2}ms total, {:.3}ms avg",
            t.elapsed().as_secs_f64() * 1000.0,
            t.elapsed().as_secs_f64() * 10.0
        );

        let t = Instant::now();
        let stats = idx.stats(&root).unwrap();
        println!(
            "indexed stats 606 files: {:.3}ms ({} words)",
            t.elapsed().as_secs_f64() * 1000.0,
            stats.words
        );

        let t = Instant::now();
        for _ in 0..100 {
            let _ = read_note_at(&root, "Perf.md").unwrap();
        }
        println!(
            "read 54KB x100: {:.2}ms total",
            t.elapsed().as_secs_f64() * 1000.0
        );
    }
}
