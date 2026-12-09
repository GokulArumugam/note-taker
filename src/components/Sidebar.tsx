import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronsUpDown,
  FilePlus2,
  FolderPlus,
  FolderSearch,
  Moon,
  PanelLeftClose,
  Search,
  Sun,
  X,
} from "lucide-react";
import { useCairn } from "../lib/store";
import type { TreeNode } from "../lib/types";
import { Logo } from "./Logo";
import { FileTree } from "./FileTree";
import { api } from "../lib/api";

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
  const tree = useCairn((s) => s.tree);
  const vault = useCairn((s) => s.vault);
  const vaultName = useCairn((s) => s.vaultName);
  const theme = useCairn((s) => s.theme);
  const activePath = useCairn((s) => s.activePath);
  const renaming = useCairn((s) => s.renaming);
  const filter = useCairn((s) => s.filter);
  const setFilter = useCairn((s) => s.setFilter);
  const stats = useCairn((s) => s.stats);
  const toggleTheme = useCairn((s) => s.toggleTheme);
  const toggleSidebar = useCairn((s) => s.toggleSidebar);
  const changeVault = useCairn((s) => s.changeVault);
  const createNote = useCairn((s) => s.createNote);
  const createFolder = useCairn((s) => s.createFolder);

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
              <PanelLeftClose size={13} />
            </button>
          </div>
          <button className="vault-row" onClick={() => void changeVault()} title="Switch vault">
            <FolderSearch size={13} className="vault-icon" />
            <span className="vault-name">{vaultName}</span>
            <ChevronsUpDown size={12} style={{ color: "var(--text-faint)" }} />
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
          Notes
          <div className="section-actions">
            <button
              className="icon-btn"
              title="New note  ⌘N"
              onClick={() => void createNote()}
            >
              <FilePlus2 size={12.5} />
            </button>
            <button
              className="icon-btn"
              title="New folder  ⌘⇧N"
              onClick={() => void createFolder()}
            >
              <FolderPlus size={12.5} />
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
            {theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
          </button>
          <button
            className="icon-btn"
            title="Reveal vault in Finder"
            onClick={() => void api.reveal(vault ?? "", "")}
          >
            <FolderSearch size={13} />
          </button>
          <span className="spacer" />
          <span className="stat-hint">
            {stats.notes} notes
          </span>
        </div>
      </div>
    </aside>
  );
}
