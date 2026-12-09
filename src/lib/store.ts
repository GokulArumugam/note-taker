import { create } from "zustand";
import { api } from "./api";
import type {
  AppConfig,
  DrawingDoc,
  EditorFontFamily,
  EntitlementStatus,
  SavePhase,
  Tab,
  Theme,
  TreeNode,
} from "./types";

const SAVE_DEBOUNCE = 450;
const saveTimers = new Map<string, number>();
let configTimer: number | undefined;
let liveSerializer: (() => { path: string; markdown: string } | null) | null = null;

export function registerEditorSerializer(
  fn: (() => { path: string; markdown: string } | null) | null,
) {
  liveSerializer = fn;
}

export interface Toast {
  id: number;
  message: string;
  tone?: "ok" | "warn";
}

interface NoteStoreState {
  booted: boolean;
  bootError: string | null;
  vault: string | null;
  vaultName: string;
  tree: TreeNode[];
  tabs: Tab[];
  activePath: string | null;
  theme: Theme;
  editorFontSize: number;
  editorFontFamily: EditorFontFamily;
  sidebarOpen: boolean;
  canvasOpen: boolean;
  split: number;
  focusMode: boolean;
  paletteOpen: boolean;
  settingsOpen: boolean;
  filter: string;
  renaming: string | null;
  confirmDelete: string | null;
  phases: Record<string, SavePhase>;
  toasts: Toast[];
  stats: { notes: number; words: number };
  recentVaults: string[];
  entitlements: EntitlementStatus | null;

  boot: () => Promise<void>;
  refreshTree: () => Promise<void>;
  refreshStats: () => Promise<void>;
  openNote: (path: string) => Promise<void>;
  closeTab: (path: string) => Promise<void>;
  closeOthers: (path: string) => Promise<void>;
  activate: (path: string) => void;
  moveTab: (from: number, to: number) => void;
  markDirty: (path: string) => void;
  updateContent: (path: string, content: string) => void;
  setDrawing: (path: string, doc: DrawingDoc) => void;
  saveTab: (path: string) => Promise<void>;
  flushAll: () => Promise<void>;
  setScroll: (path: string, top: number) => void;
  createNote: (dir?: string) => Promise<void>;
  createFolder: (dir?: string) => Promise<void>;
  renameEntry: (path: string, newName: string) => Promise<void>;
  deleteEntry: (path: string) => Promise<void>;
  setRenaming: (path: string | null) => void;
  requestDelete: (path: string | null) => void;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
  setEditorFontSize: (size: number) => void;
  setEditorFontFamily: (family: EditorFontFamily) => void;
  toggleSidebar: () => void;
  toggleCanvas: () => void;
  toggleFocus: () => void;
  setSplit: (v: number) => void;
  setPalette: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setFilter: (f: string) => void;
  pushToast: (message: string, tone?: "ok" | "warn") => void;
  dismissToast: (id: number) => void;
  changeVault: () => Promise<void>;
  openDefaultVault: () => Promise<void>;
  activateLicense: (key: string) => Promise<boolean>;
  deactivateLicense: () => Promise<void>;
}

const emptyTab = (path: string, content: string, drawing: DrawingDoc | null): Tab => ({
  path,
  title: path.split("/").pop()!.replace(/\.md$/, ""),
  content,
  savedContent: content,
  dirty: false,
  drawing,
  drawingLoaded: true,
  drawingDirty: false,
  scrollTop: 0,
});

export const useNoteStore = create<NoteStoreState>()((set, get) => {
  const persistConfig = (patch: Partial<AppConfig>, delay = 600) => {
    window.clearTimeout(configTimer);
    configTimer = window.setTimeout(() => {
      void api.setConfig(patch);
    }, delay);
  };

  const applyTheme = (theme: Theme) => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="color-scheme"]')
      ?.setAttribute("content", theme === "dark" ? "dark light" : "light dark");
  };

  const persistTabs = () => {
    persistConfig({
      lastTabs: get().tabs.map((t) => t.path),
      lastActive: get().activePath,
    });
  };

  const scheduleSave = (path: string) => {
    const existing = saveTimers.get(path);
    if (existing) window.clearTimeout(existing);
    saveTimers.set(
      path,
      window.setTimeout(() => {
        saveTimers.delete(path);
        void get().saveTab(path);
      }, SAVE_DEBOUNCE),
    );
  };

  const markPhase = (path: string, phase: SavePhase) => {
    set((s) => ({ phases: { ...s.phases, [path]: phase } }));
    if (phase === "saved") {
      window.setTimeout(() => {
        set((s) => {
          if (s.phases[path] !== "saved") return s;
          const next = { ...s.phases };
          delete next[path];
          return { phases: next };
        });
      }, 1400);
    }
  };

  const remapPath = (path: string, from: string, to: string) => {
    if (path === from) return to;
    if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
    return path;
  };

  return {
    booted: false,
    bootError: null,
    vault: null,
    vaultName: "Note Taker",
    tree: [],
    tabs: [],
    activePath: null,
    theme: "dark",
    editorFontSize: 15,
    editorFontFamily: "sans",
    sidebarOpen: true,
    canvasOpen: true,
    split: 0.46,
    focusMode: false,
    paletteOpen: false,
    settingsOpen: false,
    filter: "",
    renaming: null,
    confirmDelete: null,
    phases: {},
    toasts: [],
    stats: { notes: 0, words: 0 },
    recentVaults: [],
    entitlements: null,

    async boot() {
      try {
        const [cfg, entitlements] = await Promise.all([
          api.getConfig(),
          api.getEntitlements().catch(() => null),
        ]);
        const theme = cfg.theme ?? "dark";
        applyTheme(theme);
        let vault = cfg.vault;
        if (!vault) vault = await api.defaultVault();
        const editorFontSize = Math.min(24, Math.max(12, cfg.editorFontSize ?? 15));
        const editorFontFamily: EditorFontFamily =
          cfg.editorFontFamily === "mono" ? "mono" : "sans";
        const split = Math.min(0.72, Math.max(0.24, cfg.splitRatio ?? 0.46));
        set({
          vault,
          vaultName: vault.split("/").pop() || "Note Taker",
          theme,
          editorFontSize,
          editorFontFamily,
          split,
          recentVaults: cfg.recentVaults ?? [],
          entitlements,
        });
        await get().refreshTree();
        const allFiles: string[] = [];
        const walk = (nodes: TreeNode[]) => {
          for (const n of nodes) {
            if (n.isDir) walk(n.children ?? []);
            else if (n.name.endsWith(".md")) allFiles.push(n.path);
          }
        };
        walk(get().tree);
        const remembered = (cfg.lastTabs ?? []).filter((p) => allFiles.includes(p));
        const initial = remembered.length
          ? remembered
          : [allFiles.find((p) => p.includes("Welcome")) ?? allFiles[0]].filter(Boolean);
        await Promise.all(initial.slice(0, 6).map((p) => get().openNote(p)));
        const active =
          cfg.lastActive && get().tabs.some((t) => t.path === cfg.lastActive)
            ? cfg.lastActive
            : get().tabs[0]?.path ?? null;
        set({ activePath: active, booted: true });
        if (typeof performance !== "undefined") performance.mark("notetaker:booted");
        void get().refreshStats();
      } catch (e) {
        set({ booted: true, bootError: String(e) });
      }
    },

    async refreshTree() {
      const vault = get().vault;
      if (!vault) return;
      try {
        const tree = await api.listTree(vault);
        set({ tree });
      } catch (e) {
        get().pushToast(`Could not read vault: ${String(e)}`, "warn");
      }
    },

    async refreshStats() {
      const vault = get().vault;
      if (!vault) return;
      try {
        set({ stats: await api.countWords(vault) });
      } catch {
        /* non-critical */
      }
    },

    async openNote(path) {
      const existing = get().tabs.find((t) => t.path === path);
      if (existing) {
        set({ activePath: path, paletteOpen: false });
        persistTabs();
        return;
      }
      const vault = get().vault;
      if (!vault) return;
      try {
        const [content, drawing] = await Promise.all([
          api.readNote(vault, path),
          api.loadDrawing(vault, path).catch(() => null),
        ]);
        const tab = emptyTab(path, content, drawing);
        set((s) => {
          if (s.tabs.some((t) => t.path === path)) {
            return { activePath: path, paletteOpen: false };
          }
          return {
            tabs: [...s.tabs, tab],
            activePath: path,
            paletteOpen: false,
          };
        });
        persistTabs();
      } catch (e) {
        get().pushToast(`Could not open note: ${String(e)}`, "warn");
      }
    },

    activate(path) {
      if (get().activePath === path) return;
      set({ activePath: path });
      persistTabs();
    },

    moveTab(from, to) {
      set((s) => {
        const tabs = [...s.tabs];
        const [moved] = tabs.splice(from, 1);
        tabs.splice(to, 0, moved);
        return { tabs };
      });
      persistTabs();
    },

    async closeTab(path) {
      await get().saveTab(path);
      const { tabs, activePath } = get();
      const idx = tabs.findIndex((t) => t.path === path);
      const next = tabs.filter((t) => t.path !== path);
      let active = activePath;
      if (activePath === path) active = next[Math.min(idx, next.length - 1)]?.path ?? null;
      set({ tabs: next, activePath: active });
      persistTabs();
    },

    closeOthers(path) {
      const keep = get().tabs.find((t) => t.path === path);
      if (!keep) return Promise.resolve();
      for (const t of get().tabs) if (t.path !== path) void get().saveTab(t.path);
      set({ tabs: [keep], activePath: path });
      persistTabs();
      return Promise.resolve();
    },

    markDirty(path) {
      const existing = get().tabs.find((t) => t.path === path);
      if (existing && !existing.dirty) {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.path === path ? { ...t, dirty: true } : t)),
        }));
      }
      scheduleSave(path);
    },

    updateContent(path, content) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.path === path
            ? { ...t, content, dirty: content !== t.savedContent }
            : t,
        ),
      }));
      scheduleSave(path);
    },

    setDrawing(path, doc) {
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.path === path ? { ...t, drawing: doc, drawingDirty: true } : t,
        ),
      }));
      scheduleSave(path);
    },

    setScroll(path, top) {
      set((s) => ({
        tabs: s.tabs.map((t) => (t.path === path ? { ...t, scrollTop: top } : t)),
      }));
    },

    async saveTab(path) {
      const vault = get().vault;
      if (!vault) return;

      // Pull fresh markdown from live editor if this tab is currently mounted
      if (liveSerializer) {
        const snap = liveSerializer();
        if (snap && snap.path === path) {
          const current = get().tabs.find((t) => t.path === path);
          if (current && current.content !== snap.markdown) {
            set((s) => ({
              tabs: s.tabs.map((t) =>
                t.path === path
                  ? {
                      ...t,
                      content: snap.markdown,
                      dirty: snap.markdown !== t.savedContent,
                    }
                  : t,
              ),
            }));
          }
        }
      }

      const tab = get().tabs.find((t) => t.path === path);
      if (!tab || (!tab.dirty && !tab.drawingDirty)) return;

      const contentAtSave = tab.content;
      const drawingAtSave = tab.drawing;
      markPhase(path, "saving");
      try {
        const jobs: Promise<unknown>[] = [];
        if (tab.dirty) jobs.push(api.writeNote(vault, path, contentAtSave));
        if (tab.drawingDirty && drawingAtSave)
          jobs.push(api.saveDrawing(vault, path, drawingAtSave));
        await Promise.all(jobs);
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.path === path
              ? {
                  ...t,
                  savedContent: contentAtSave,
                  dirty: t.content !== contentAtSave,
                  drawingDirty:
                    t.drawingDirty && (drawingAtSave === null || t.drawing !== drawingAtSave),
                }
              : t,
          ),
        }));
        markPhase(path, "saved");
        const still = get().tabs.find((t) => t.path === path);
        if (still?.dirty || still?.drawingDirty) scheduleSave(path);
        void get().refreshStats();
      } catch (e) {
        markPhase(path, "error");
        get().pushToast(`Save failed: ${String(e)}`, "warn");
      }
    },

    async flushAll() {
      const dirty = get().tabs.filter((t) => t.dirty || t.drawingDirty);
      await Promise.all(dirty.map((t) => get().saveTab(t.path)));
    },

    async createNote(dir) {
      const vault = get().vault;
      if (!vault) return;
      const target = dir ?? get().activePath?.split("/").slice(0, -1).join("/") ?? "";
      try {
        const path = await api.createNote(vault, target, "Untitled");
        await get().refreshTree();
        await get().openNote(path);
        set({ renaming: path });
        void get().refreshStats();
      } catch (e) {
        get().pushToast(`Could not create note: ${String(e)}`, "warn");
      }
    },

    async createFolder(dir) {
      const vault = get().vault;
      if (!vault) return;
      const target = dir ?? get().activePath?.split("/").slice(0, -1).join("/") ?? "";
      try {
        const path = await api.createFolder(vault, target, "New folder");
        await get().refreshTree();
        set({ renaming: path });
      } catch (e) {
        get().pushToast(`Could not create folder: ${String(e)}`, "warn");
      }
    },

    async renameEntry(path, newName) {
      const vault = get().vault;
      const name = newName.trim();
      if (!vault || !name) {
        set({ renaming: null });
        return;
      }
      const currentName = path.split("/").pop()!.replace(/\.md$/, "");
      if (name === currentName) {
        set({ renaming: null });
        return;
      }
      try {
        const next = await api.renameEntry(vault, path, name);
        set((s) => ({
          tabs: s.tabs.map((t) => {
            const mapped = remapPath(t.path, path, next);
            return mapped === t.path
              ? t
              : {
                  ...t,
                  path: mapped,
                  title: mapped.split("/").pop()!.replace(/\.md$/, ""),
                };
          }),
          activePath: s.activePath ? remapPath(s.activePath, path, next) : null,
          renaming: null,
        }));
        await get().refreshTree();
        persistTabs();
        get().pushToast("Renamed");
      } catch (e) {
        get().pushToast(`Rename failed: ${String(e)}`, "warn");
      }
    },

    async deleteEntry(path) {
      const vault = get().vault;
      if (!vault) return;
      try {
        await api.deleteEntry(vault, path);
        const affected = get().tabs.filter(
          (t) => t.path === path || t.path.startsWith(`${path}/`),
        );
        set((s) => {
          const remaining = s.tabs.filter((t) => !affected.some((a) => a.path === t.path));
          const active = affected.some((a) => a.path === s.activePath)
            ? remaining[0]?.path ?? null
            : s.activePath;
          return { tabs: remaining, activePath: active, confirmDelete: null };
        });
        await get().refreshTree();
        persistTabs();
        void get().refreshStats();
        get().pushToast("Moved to trash");
      } catch (e) {
        get().pushToast(`Delete failed: ${String(e)}`, "warn");
        set({ confirmDelete: null });
      }
    },

    setRenaming(path) {
      set({ renaming: path });
    },
    requestDelete(path) {
      set({ confirmDelete: path });
    },

    toggleTheme() {
      const theme: Theme = get().theme === "dark" ? "light" : "dark";
      get().setTheme(theme);
    },
    setTheme(theme) {
      applyTheme(theme);
      set({ theme });
      persistConfig({ theme }, 0);
    },
    setEditorFontSize(size) {
      const next = Math.min(24, Math.max(12, Math.round(size)));
      set({ editorFontSize: next });
      persistConfig({ editorFontSize: next }, 120);
    },
    setEditorFontFamily(family) {
      set({ editorFontFamily: family });
      persistConfig({ editorFontFamily: family }, 120);
    },

    toggleSidebar() {
      set((s) => ({ sidebarOpen: !s.sidebarOpen }));
    },
    toggleCanvas() {
      set((s) => {
        const canvasOpen = !s.canvasOpen;
        return { canvasOpen, split: canvasOpen ? Math.max(s.split, 0.34) : s.split };
      });
    },
    toggleFocus() {
      set((s) => ({ focusMode: !s.focusMode }));
    },
    setSplit(v) {
      const next = Math.min(0.72, Math.max(0.24, v));
      set({ split: next });
      persistConfig({ splitRatio: next }, 400);
    },
    setPalette(open) {
      set({ paletteOpen: open });
    },
    setSettingsOpen(open) {
      set({ settingsOpen: open });
    },
    setFilter(filter) {
      set({ filter });
    },
    pushToast(message, tone = "ok") {
      const id = Date.now() + Math.random();
      set((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, tone }] }));
      window.setTimeout(() => get().dismissToast(id), 2800);
    },
    dismissToast(id) {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },

    async changeVault() {
      try {
        await get().flushAll();
        const picked = await api.pickVault();
        if (!picked) return;
        await api.setConfig({ vault: picked, lastTabs: [], lastActive: null });
        saveTimers.forEach((t) => window.clearTimeout(t));
        saveTimers.clear();
        set({
          vault: picked,
          vaultName: picked.split("/").pop() || "Vault",
          tabs: [],
          activePath: null,
          filter: "",
        });
        await get().refreshTree();
        const first = findFirstNote(get().tree);
        if (first) await get().openNote(first);
        void get().refreshStats();
        get().pushToast(`Opened ${picked.split("/").pop()}`);
      } catch (e) {
        get().pushToast(`Could not open vault: ${String(e)}`, "warn");
      }
    },

    async openDefaultVault() {
      try {
        const vault = await api.defaultVault();
        await api.setConfig({ vault, lastTabs: [], lastActive: null });
        set({ vault, vaultName: vault.split("/").pop() || "Vault", tabs: [], activePath: null });
        await get().refreshTree();
        const first = findFirstNote(get().tree);
        if (first) await get().openNote(first);
        get().pushToast("Opened starter vault");
      } catch (e) {
        get().pushToast(String(e), "warn");
      }
    },

    async activateLicense(key) {
      try {
        const status = await api.activateLicense(key);
        set({ entitlements: status });
        get().pushToast("Pro license activated");
        return true;
      } catch (e) {
        get().pushToast(String(e), "warn");
        return false;
      }
    },

    async deactivateLicense() {
      try {
        const status = await api.deactivateLicense();
        set({ entitlements: status });
        get().pushToast("License removed");
      } catch (e) {
        get().pushToast(String(e), "warn");
      }
    },
  };
});

/** Backward-compatible alias used by E2E and perf hooks. */
export const useCairn = useNoteStore;

function findFirstNote(tree: TreeNode[]): string | null {
  for (const n of tree) {
    if (n.isDir) {
      const inner = findFirstNote(n.children ?? []);
      if (inner) return inner;
    } else if (n.name.endsWith(".md")) return n.path;
  }
  return null;
}

export function flattenNotes(tree: TreeNode[]): { path: string; title: string; dir: string }[] {
  const out: { path: string; title: string; dir: string }[] = [];
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      if (n.isDir) walk(n.children ?? []);
      else if (n.name.endsWith(".md")) {
        const parts = n.path.split("/");
        out.push({
          path: n.path,
          title: parts[parts.length - 1].replace(/\.md$/, ""),
          dir: parts.slice(0, -1).join("/"),
        });
      }
    }
  };
  walk(tree);
  return out;
}
