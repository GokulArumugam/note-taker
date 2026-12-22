mod commands;
mod config;
mod drawing;
mod error;
mod folder;
mod notes;
mod search;
mod vault;

use commands::AppState;
use tauri::{Emitter, Manager};

fn setup_menu(app: &tauri::App) {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};

    // The predefined Quit item terminates the process without a close request,
    // dropping edits still waiting on the autosave timer. Close the window
    // instead: the frontend flushes, destroys it, and the app exits.
    let Ok(quit) = MenuItemBuilder::with_id("quit", "Quit Note Taker")
        .accelerator("CmdOrCtrl+Q")
        .build(app)
    else {
        return;
    };
    let Ok(open_folder) = MenuItemBuilder::with_id("open-folder", "Open Folder…")
        .accelerator("CmdOrCtrl+O")
        .build(app)
    else {
        return;
    };
    let Ok(file_menu) = SubmenuBuilder::new(app, "File").item(&open_folder).build() else {
        return;
    };
    app.on_menu_event(|handle, event| match event.id().as_ref() {
        "quit" => match handle.get_webview_window("main") {
            Some(window) => {
                let _ = window.close();
            }
            None => handle.exit(0),
        },
        "open-folder" => {
            let _ = handle.emit("menu:open-folder", ());
        }
        _ => {}
    });

    let Ok(app_menu) = SubmenuBuilder::new(app, "Note Taker")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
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
        .items(&[&app_menu, &file_menu, &edit_menu, &window_menu])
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
            commands::pick_folder,
            commands::open_vault,
            commands::default_vault,
            commands::list_tree,
            commands::read_note,
            commands::write_note,
            commands::check_notes,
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
    use super::config::{merge_json, view_config, AppConfig};
    use super::folder::open_folder;
    use super::notes::{changed_notes, load_note, save_note, KnownNote};
    use super::drawing::{drawing_path, load_drawing_at, save_drawing_at};
    use super::search::{search_at, stats_at, VaultIndex};
    use super::vault::{
        create_folder_at, create_note_at, delete_entry_at, migrate_storage,
        read_image_at, read_note_at, rename_entry_at, safe_join, save_image_at, scan_tree, seed_vault,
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
        let entries: Vec<_> = fs::read_dir(trash).unwrap().flatten().collect();
        assert_eq!(entries.len(), 1);
        // The drawing stays recoverable next to the trashed note.
        let kept = root
            .join(".notetaker/trash-drawings")
            .join(entries[0].file_name())
            .join(drawing_path(&root, "Doomed.md").file_name().unwrap());
        assert!(kept.exists());
    }

    #[test]
    fn tree_is_sorted_and_hides_dotfiles() {
        let (_d, root) = root();
        write_note_at(&root, "b.md", "b").unwrap();
        write_note_at(&root, "A/a.md", "a").unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian/app.json"), "{}").unwrap();
        let tree = scan_tree(&root).unwrap().tree;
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
    fn stale_index_rereads_only_changed_files() {
        let (_d, root) = root();
        for i in 0..20 {
            write_note_at(&root, &format!("N{i}.md"), "alpha").unwrap();
        }
        let idx = VaultIndex::new();
        assert_eq!(idx.sync_reads(&root), 20);
        assert_eq!(idx.sync_reads(&root), 0);

        // Edited, added and removed outside the app
        fs::write(root.join("N3.md"), "changed elsewhere").unwrap();
        fs::write(root.join("New.md"), "zebra").unwrap();
        fs::remove_file(root.join("N4.md")).unwrap();
        idx.mark_stale(&root);
        assert_eq!(idx.search(&root, "elsewhere").unwrap()[0].path, "N3.md");
        assert_eq!(idx.search(&root, "zebra").unwrap()[0].path, "New.md");
        assert_eq!(idx.stats(&root).unwrap().notes, 20);
        assert_eq!(idx.sync_reads(&root), 0);
    }

    #[test]
    fn snippets_handle_multibyte_text() {
        let (_d, root) = root();
        let body = format!("{} வணக்கம் Kafka {}", "é".repeat(200), "ü".repeat(200));
        write_note_at(&root, "T.md", &body).unwrap();
        let hits = search_at(&root, "kafka").unwrap();
        assert!(hits[0].snippet.contains("வணக்கம் Kafka"));
        assert!(hits[0].snippet.chars().count() < 160);
    }

    #[test]
    fn opens_existing_folder_and_explains_contents() {
        let (_d, root) = root();
        let jobs = root.join("notes/job hunt ✓");
        fs::create_dir_all(jobs.join("Companies")).unwrap();
        fs::write(jobs.join("Plan.MD"), "a").unwrap();
        fs::write(jobs.join("Companies/Acme.markdown"), "b").unwrap();
        fs::write(jobs.join("resume.pdf"), "x").unwrap();
        let info = open_folder(jobs.to_str().unwrap(), Some(&root)).unwrap();
        assert_eq!((info.notes, info.other_files), (2, 1));
        assert_eq!(info.name, "job hunt ✓");
        assert!(info.writable);
        // Opening leaves nothing behind in someone else's folder
        assert_eq!(fs::read_dir(&jobs).unwrap().count(), 3);

        // A symlink to the folder opens the real one, so recents never duplicate
        std::os::unix::fs::symlink(&jobs, root.join("link")).unwrap();
        let linked = open_folder(root.join("link").to_str().unwrap(), None).unwrap();
        assert_eq!(linked.path, info.path);
    }

    #[test]
    fn refuses_unusable_folders_with_a_reason() {
        use std::os::unix::fs::PermissionsExt;
        let (_d, root) = root();
        let err = |p: &str| open_folder(p, Some(&root)).unwrap_err();
        assert!(err("").contains("Choose a folder"));
        assert!(err("/nope/missing").contains("could not be found"));
        assert!(err("/").contains("inside it"));
        assert!(err(root.to_str().unwrap()).contains("inside it")); // home itself
        fs::write(root.join("a.md"), "").unwrap();
        assert!(err(root.join("a.md").to_str().unwrap()).contains("is a file"));

        let locked = root.join("locked");
        fs::create_dir(&locked).unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let message = err(locked.to_str().unwrap());
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
        assert!(message.contains("cannot be accessed"), "{message}");
        assert!(!open_folder(locked.to_str().unwrap(), None).unwrap().writable);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn unreadable_subfolder_does_not_break_the_vault() {
        use std::os::unix::fs::PermissionsExt;
        let (_d, root) = root();
        write_note_at(&root, "Ok.md", "kafka").unwrap();
        fs::create_dir(root.join("Locked")).unwrap();
        fs::set_permissions(root.join("Locked"), fs::Permissions::from_mode(0o000)).unwrap();
        let tree = scan_tree(&root);
        let hits = search_at(&root, "kafka");
        fs::set_permissions(root.join("Locked"), fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(tree.unwrap().tree.len(), 2);
        assert_eq!(hits.unwrap().len(), 1);
    }

    #[test]
    fn external_edits_become_a_conflict_copy() {
        let (_d, root) = root();
        write_note_at(&root, "A.md", "start").unwrap();
        let opened = load_note(&root, "A.md").unwrap();

        let saved = save_note(&root, "A.md", "mine 1", Some(&opened.version)).unwrap();
        assert!(saved.conflict_copy.is_none());

        fs::write(root.join("A.md"), "theirs").unwrap();
        let known = vec![KnownNote { path: "A.md".into(), version: saved.version.clone() }];
        let changed = changed_notes(&root, known);
        assert_eq!(changed[0].file.as_ref().unwrap().content, "theirs");

        let result = save_note(&root, "A.md", "mine 2", Some(&saved.version)).unwrap();
        assert_eq!(result.conflict_copy.as_deref(), Some("A (conflict copy).md"));
        assert_eq!(read_note_at(&root, "A.md").unwrap(), "mine 2");
        assert_eq!(read_note_at(&root, "A (conflict copy).md").unwrap(), "theirs");

        fs::remove_file(root.join("A.md")).unwrap();
        let known = vec![KnownNote { path: "A.md".into(), version: result.version }];
        assert!(changed_notes(&root, known)[0].file.is_none());
    }

    #[test]
    fn saving_keeps_permissions_and_respects_read_only() {
        use std::os::unix::fs::PermissionsExt;
        let (_d, root) = root();
        write_note_at(&root, "A.md", "x").unwrap();
        let set = |mode| fs::set_permissions(root.join("A.md"), fs::Permissions::from_mode(mode));
        set(0o600).unwrap();
        write_note_at(&root, "A.md", "y").unwrap();
        let mode = fs::metadata(root.join("A.md")).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        set(0o444).unwrap();
        assert!(write_note_at(&root, "A.md", "z").unwrap_err().contains("read-only"));
        assert_eq!(read_note_at(&root, "A.md").unwrap(), "y");
    }

    #[test]
    fn rename_allows_case_changes_and_keeps_extension() {
        let (_d, root) = root();
        write_note_at(&root, "notes.md", "x").unwrap();
        assert_eq!(rename_entry_at(&root, "notes.md", "Notes").unwrap(), "Notes.md");
        assert_eq!(scan_tree(&root).unwrap().tree[0].name, "Notes.md");
        write_note_at(&root, "Old.markdown", "x").unwrap();
        assert_eq!(rename_entry_at(&root, "Old.markdown", "v1.2").unwrap(), "v1.2.markdown");
        assert!(rename_entry_at(&root, "v1.2.markdown", "  ").is_err());
        write_note_at(&root, "Taken.md", "x").unwrap();
        assert!(rename_entry_at(&root, "Notes.md", "Taken").is_err());
    }

    #[test]
    fn missing_vault_is_reported_not_forgotten() {
        let view = view_config(AppConfig {
            vault: Some("/Volumes/Gone/notes".into()),
            recent_vaults: vec!["/Volumes/Gone/notes".into(), "/tmp".into()],
            last_tabs: vec!["a.md".into()],
            ..Default::default()
        });
        assert_eq!(view.missing_vault.as_deref(), Some("/Volumes/Gone/notes"));
        assert!(view.config.vault.is_none() && view.config.last_tabs.is_empty());
        assert_eq!(view.config.recent_vaults, vec!["/tmp".to_string()]);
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
        let tree = scan_tree(&root).unwrap().tree;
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
    fn image_asset_roundtrip_and_dedup() {
        let (_d, root) = root();
        let bytes = b"\x89PNG\r\n\x1a\nhello-image";
        let p1 = save_image_at(&root, bytes, "png").unwrap();
        let p2 = save_image_at(&root, bytes, "png").unwrap();
        assert_eq!(p1, p2);
        assert!(p1.starts_with(".notetaker/assets/"));
        assert_eq!(read_image_at(&root, "Deep/Note.md", &p1).unwrap(), bytes);
        assert!(read_image_at(&root, "A.md", "../escape.png").is_err());

        // Links written by other apps: relative to the note, `..`, encoded spaces
        fs::create_dir_all(root.join("Jobs/images")).unwrap();
        fs::write(root.join("Jobs/images/a b.png"), bytes).unwrap();
        assert!(read_image_at(&root, "Jobs/Acme.md", "images/a%20b.png").is_ok());
        assert!(read_image_at(&root, "Jobs/Deep/X.md", "../images/a b.png").is_ok());
        assert!(read_image_at(&root, "Jobs/Acme.md", "../../../etc/hosts").is_err());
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
        let tree = scan_tree(&root).unwrap().tree;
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
        for _ in 0..20 {
            idx.mark_stale(&root);
            idx.stats(&root).unwrap();
        }
        println!(
            "index refresh after create/rename/delete: {:.2}ms avg",
            t.elapsed().as_secs_f64() * 50.0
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
