import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronsUpDown,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Moon,
  PanelLeftClose,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { useNoteStore } from "../lib/store";
import type { TreeNode } from "../lib/types";
import { Logo } from "./Logo";
import { FileTree } from "./FileTree";
import { ContextMenu, type MenuAction } from "./ContextMenu";
import { dirOf, shortPath } from "../lib/format";

function collectDirs(nodes: TreeNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.isDir) {
      out.push(n.path);
      collectDirs(n.children ?? [], out);
    }
  }
  return out;
}

export function Sidebar() {
  const tree = useNoteStore((s) => s.tree);
  const vault = useNoteStore((s) => s.vault);
  const vaultName = useNoteStore((s) => s.vaultName);
  const theme = useNoteStore((s) => s.theme);
  const activePath = useNoteStore((s) => s.activePath);
  const renaming = useNoteStore((s) => s.renaming);
  const filter = useNoteStore((s) => s.filter);
  const setFilter = useNoteStore((s) => s.setFilter);
  const stats = useNoteStore((s) => s.stats);
  const toggleTheme = useNoteStore((s) => s.toggleTheme);
  const toggleSidebar = useNoteStore((s) => s.toggleSidebar);
  const changeVault = useNoteStore((s) => s.changeVault);
  const openVault = useNoteStore((s) => s.openVault);
  const reveal = useNoteStore((s) => s.reveal);
  const recentVaults = useNoteStore((s) => s.recentVaults);
  const [vaultMenu, setVaultMenu] = useState<{ x: number; y: number } | null>(null);
  const createNote = useNoteStore((s) => s.createNote);
  const createFolder = useNoteStore((s) => s.createFolder);
  const setSettingsOpen = useNoteStore((s) => s.setSettingsOpen);

  const initialised = useRef<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const dirs = useMemo(() => collectDirs(tree), [tree]);

  useEffect(() => {
    if (!vault || initialised.current === vault) return;
    initialised.current = vault;
    try {
      const raw = localStorage.getItem(`cairn.expanded:${vault}`);
      if (raw) {
        setExpanded(new Set(JSON.parse(raw) as string[]));
        return;
      }
    } catch {
      /* ignore */
    }
    setExpanded(new Set(dirs));
  }, [vault, dirs]);

  useEffect(() => {
    if (!vault || initialised.current !== vault) return;
    try {
      localStorage.setItem(`cairn.expanded:${vault}`, JSON.stringify([...expanded]));
    } catch {
      /* ignore */
    }
  }, [expanded, vault]);

  useEffect(() => {
    if (!activePath) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      const parts = activePath.split("/");
      for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
      return next;
    });
  }, [activePath]);

  useEffect(() => {
    if (!renaming) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      const parts = renaming.split("/");
      for (let i = 1; i <= parts.length; i++) next.add(parts.slice(0, i).join("/"));
      return next;
    });
    const t = window.setTimeout(() => {
      const el = scrollRef.current?.querySelector(
        `[data-path="${CSS.escape(renaming)}"]`,
      ) as HTMLElement | null;
      el?.scrollIntoView({ block: "nearest" });
    }, 60);
    return () => window.clearTimeout(t);
  }, [renaming]);

  useEffect(() => {
    if (!activePath) return;
    const t = window.setTimeout(() => {
      const el = scrollRef.current?.querySelector(
        `[data-path="${CSS.escape(activePath)}"]`,
      ) as HTMLElement | null;
      el?.scrollIntoView({ block: "nearest" });
    }, 30);
    return () => window.clearTimeout(t);
  }, [activePath]);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-inner">
        <div className="sidebar-head" data-tauri-drag-region>
          <div className="wordmark" data-tauri-drag-region>
            <Logo />
            <span className="wordmark-name">Note Taker</span>
            <span className="wordmark-spacer" />
            <button
              className="icon-btn"
              title="Hide sidebar  ⌘1"
              onClick={toggleSidebar}
              style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
            >
              <PanelLeftClose size={14} />
            </button>
          </div>
          <button
            className="vault-row"
            title={vault ? shortPath(vault) : "Open a folder"}
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setVaultMenu({ x: r.left, y: r.bottom + 4 });
            }}
          >
            <FolderSearch size={13.5} className="vault-icon" />
            <span className="vault-name">{vaultName}</span>
            <ChevronsUpDown size={12} className="vault-chevron" />
          </button>
        </div>

        <div className="sidebar-search">
          <Search size={13} style={{ flex: "0 0 auto" }} />
          <input
            ref={searchRef}
            value={filter}
            placeholder="Filter notes…"
            spellCheck={false}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilter("");
                searchRef.current?.blur();
              }
            }}
          />
          {filter ? (
            <button
              className="icon-btn"
              style={{ width: 18, height: 18 }}
              onClick={() => setFilter("")}
              title="Clear filter"
            >
              <X size={11} />
            </button>
          ) : (
            <span className="kbd">⌘K</span>
          )}
        </div>

        <div className="section-head">
          <span>Notes</span>
          <div className="section-actions">
            <button
              className="icon-btn"
              title="New note  ⌘N"
              onClick={() => void createNote()}
            >
              <FilePlus2 size={13} />
            </button>
            <button
              className="icon-btn"
              title="New folder  ⌘⇧N"
              onClick={() => void createFolder()}
            >
              <FolderPlus size={13} />
            </button>
          </div>
        </div>

        <div className="tree-scroll" ref={scrollRef} role="tree">
          <FileTree
            nodes={tree}
            filter={filter}
            expanded={expanded}
            toggleFolder={toggleFolder}
            forceOpen={!!filter}
          />
        </div>

        <div className="sidebar-foot">
          <button
            className="icon-btn"
            title={theme === "dark" ? "Switch to light  ⌘⇧L" : "Switch to dark  ⌘⇧L"}
            onClick={toggleTheme}
          >
            {theme === "dark" ? <Sun size={13.5} /> : <Moon size={13.5} />}
          </button>
          <button
            className="icon-btn"
            title="Reveal vault in Finder"
            onClick={() => void reveal("")}
          >
            <FolderSearch size={13.5} />
          </button>
          <button
            className="icon-btn"
            title="Preferences  ⌘,"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={13.5} />
          </button>
          <span className="spacer" />
          <span className="stat-hint">{stats.notes} notes</span>
        </div>
      </div>
      {vaultMenu && (
        <ContextMenu
          x={vaultMenu.x}
          y={vaultMenu.y}
          onClose={() => setVaultMenu(null)}
          items={[
            ...recentVaults
              .filter((path) => path !== vault)
              .map(
                (path): MenuAction => ({
                  label: path.split("/").pop() || path,
                  icon: Folder,
                  shortcut: shortPath(dirOf(path)),
                  onClick: () => void openVault(path),
                }),
              ),
            {
              label: "Open folder…",
              icon: FolderOpen,
              shortcut: "⌘O",
              separator: recentVaults.some((path) => path !== vault),
              onClick: () => void changeVault(),
            },
            {
              label: "Reveal in Finder",
              icon: FolderSearch,
              disabled: !vault,
              onClick: () => void reveal(""),
            },
          ]}
        />
      )}
    </aside>
  );
}
