import { create } from "zustand";
import { api } from "./api";
import type {
  AppConfig,
  DrawingDoc,
  EditorFontFamily,
  NoteFile,
  SavePhase,
  Tab,
  Theme,
  TreeNode,
  VaultInfo,
} from "./types";
import { isNote, titleOf } from "./format";

const SAVE_DEBOUNCE = 450;
const saveTimers = new Map<string, number>();
const inflightSaves = new Map<string, Promise<void>>();
let configTimer: number | undefined;
let pendingConfig: Partial<AppConfig> | null = null;
let switching = false;
let checkingDisk = false;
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
  /** Why no vault is open, shown on the start screen. */
  vaultNotice: string | null;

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
  openVault: (path: string) => Promise<boolean>;
  syncFromDisk: () => Promise<void>;
  reveal: (path: string) => Promise<void>;
}

const emptyTab = (path: string, file: NoteFile, drawing: DrawingDoc | null): Tab => ({
  path,
  title: titleOf(path),
  content: file.content,
  savedContent: file.content,
  version: file.version,
  rev: 0,
  dirty: false,
  drawing,
  drawingLoaded: true,
  drawingDirty: false,
  scrollTop: 0,
});

export const useNoteStore = create<NoteStoreState>()((set, get) => {
  const flushConfig = async () => {
    window.clearTimeout(configTimer);
    const patch = pendingConfig;
    pendingConfig = null;
    if (patch) await api.setConfig(patch).catch(() => undefined);
  };

  // Patches share one timer, so merge them or the later one drops the earlier.
  const persistConfig = (patch: Partial<AppConfig>, delay = 600) => {
    pendingConfig = { ...pendingConfig, ...patch };
    window.clearTimeout(configTimer);
    configTimer = window.setTimeout(() => void flushConfig(), delay);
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

  const writeTab = async (path: string) => {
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
      let version = tab.version;
      let conflictCopy: string | null = null;
      if (tab.dirty)
        jobs.push(
          api.writeNote(vault, path, contentAtSave, tab.version).then((saved) => {
            ({ version, conflictCopy } = saved);
          }),
        );
      if (tab.drawingDirty && drawingAtSave)
        jobs.push(api.saveDrawing(vault, path, drawingAtSave));
      await Promise.all(jobs);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.path === path
            ? {
                ...t,
                savedContent: contentAtSave,
                version,
                dirty: t.content !== contentAtSave,
                drawingDirty:
                  t.drawingDirty && (drawingAtSave === null || t.drawing !== drawingAtSave),
              }
            : t,
        ),
      }));
      markPhase(path, "saved");
      if (conflictCopy) {
        get().pushToast(`Another app changed this note. Its text is in “${titleOf(conflictCopy)}”`, "warn");
        void get().refreshTree();
      }
      const still = get().tabs.find((t) => t.path === path);
      if (still?.dirty || still?.drawingDirty) scheduleSave(path);
      void get().refreshStats();
    } catch (e) {
      markPhase(path, "error");
      get().pushToast(`Save failed: ${errorText(e)}`, "warn");
    }
  };

  /** Show a validated folder. All state changes at once, so no view mixes two vaults. */
  const showVault = async (info: VaultInfo, tabs: string[] = [], active?: string | null) => {
    saveTimers.forEach((t) => window.clearTimeout(t));
    saveTimers.clear();
    set((s) => ({
      vault: info.path,
      vaultName: info.name,
      tree: info.tree,
      tabs: [],
      activePath: null,
      filter: "",
      renaming: null,
      confirmDelete: null,
      phases: {},
      bootError: null,
      vaultNotice: null,
      recentVaults: [info.path, ...s.recentVaults.filter((v) => v !== info.path)].slice(0, 8),
    }));
    const notes = flattenNotes(info.tree).map((n) => n.path);
    let open = tabs.filter((p) => notes.includes(p)).slice(0, 20);
    if (!open.length) {
      const first = notes.find((p) => p.includes("Welcome")) ?? findFirstNote(info.tree);
      open = first ? [first] : [];
    }
    await Promise.all(open.map((p) => get().openNote(p)));
    set((s) => {
      const sorted = [...s.tabs].sort((a, b) => open.indexOf(a.path) - open.indexOf(b.path));
      const wanted = sorted.find((t) => t.path === active) ?? sorted[0];
      return { tabs: sorted, activePath: wanted?.path ?? null };
    });
    persistTabs();
    void get().refreshStats();
  };

  /** Save everything; false means something could not be saved. */
  const settle = async () => {
    window.dispatchEvent(new Event("notetaker:flush-editor"));
    await get().flushAll();
    return !get().tabs.some((t) => t.dirty || t.drawingDirty);
  };

  const isUnsaved = (path: string) =>
    get().tabs.some((t) => t.path === path && (t.dirty || t.drawingDirty));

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
    vaultNotice: null,

    async boot() {
      try {
        const cfg = await api.getConfig();
        const theme = cfg.theme ?? "dark";
        applyTheme(theme);
        set({
          theme,
          editorFontSize: Math.min(24, Math.max(12, cfg.editorFontSize ?? 15)),
          editorFontFamily: cfg.editorFontFamily === "mono" ? "mono" : "sans",
          split: Math.min(0.72, Math.max(0.24, cfg.splitRatio ?? 0.46)),
          recentVaults: cfg.recentVaults ?? [],
          bootError: null,
        });
        const firstRun = !cfg.vault && !cfg.missingVault && !cfg.recentVaults?.length;
        const path = firstRun ? await api.defaultVault() : cfg.vault;
        if (path) {
          try {
            await showVault(await api.openVault(path), cfg.lastTabs, cfg.lastActive);
          } catch (e) {
            set({ vaultNotice: errorText(e) });
          }
        } else if (cfg.missingVault) {
          set({
            vaultNotice: `“${cfg.missingVault}” could not be found. It may have been moved, renamed, or be on a disconnected drive.`,
          });
        }
        set({ booted: true });
        if (typeof performance !== "undefined") performance.mark("notetaker:booted");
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
        get().pushToast(`Could not read vault: ${errorText(e)}`, "warn");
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
        const [file, drawing] = await Promise.all([
          api.readNote(vault, path),
          api.loadDrawing(vault, path).catch(() => null),
        ]);
        const tab = emptyTab(path, file, drawing);
        set((s) => {
          if (s.vault !== vault) return s;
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
        get().pushToast(`Could not open note: ${errorText(e)}`, "warn");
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
      if (isUnsaved(path)) return; // save failed: keep the only copy open
      const { tabs, activePath } = get();
      const idx = tabs.findIndex((t) => t.path === path);
      const next = tabs.filter((t) => t.path !== path);
      let active = activePath;
      if (activePath === path) active = next[Math.min(idx, next.length - 1)]?.path ?? null;
      set({ tabs: next, activePath: active });
      persistTabs();
    },

    async closeOthers(path) {
      if (!get().tabs.some((t) => t.path === path)) return;
      const others = get().tabs.filter((t) => t.path !== path);
      await Promise.all(others.map((t) => get().saveTab(t.path)));
      set((s) => ({
        tabs: s.tabs.filter((t) => t.path === path || isUnsaved(t.path)),
        activePath: path,
      }));
      persistTabs();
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
      if (!get().tabs.some((t) => t.path === path)) return;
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
      if (!get().tabs.some((t) => t.path === path)) return;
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

    // One write per note at a time, so an older save can never land last.
    async saveTab(path) {
      const previous = inflightSaves.get(path) ?? Promise.resolve();
      const run = previous.then(() => writeTab(path));
      inflightSaves.set(path, run);
      try {
        await run;
      } finally {
        if (inflightSaves.get(path) === run) inflightSaves.delete(path);
      }
    },

    async flushAll() {
      const dirty = get().tabs.filter((t) => t.dirty || t.drawingDirty);
      await Promise.all([...dirty.map((t) => get().saveTab(t.path)), flushConfig()]);
    },

    async createNote(dir) {
      const vault = get().vault;
      if (!vault) return get().pushToast("Open a folder first", "warn");
      const target = dir ?? get().activePath?.split("/").slice(0, -1).join("/") ?? "";
      try {
        const path = await api.createNote(vault, target, "Untitled");
        await get().refreshTree();
        await get().openNote(path);
        set({ renaming: path });
        void get().refreshStats();
      } catch (e) {
        get().pushToast(`Could not create note: ${errorText(e)}`, "warn");
      }
    },

    async createFolder(dir) {
      const vault = get().vault;
      if (!vault) return get().pushToast("Open a folder first", "warn");
      const target = dir ?? get().activePath?.split("/").slice(0, -1).join("/") ?? "";
      try {
        const path = await api.createFolder(vault, target, "New folder");
        await get().refreshTree();
        set({ renaming: path });
      } catch (e) {
        get().pushToast(`Could not create folder: ${errorText(e)}`, "warn");
      }
    },

    async renameEntry(path, newName) {
      const vault = get().vault;
      const name = newName.trim();
      if (!vault || !name) {
        set({ renaming: null });
        return;
      }
      const currentName = titleOf(path);
      if (name === currentName) {
        set({ renaming: null });
        return;
      }
      try {
        // Pending edits are keyed by the old path; write them before it moves.
        if (!(await settle())) {
          set({ renaming: null });
          return;
        }
        const next = await api.renameEntry(vault, path, name);
        set((s) => ({
          tabs: s.tabs.map((t) => {
            const mapped = remapPath(t.path, path, next);
            return mapped === t.path
              ? t
              : {
                  ...t,
                  path: mapped,
                  title: titleOf(mapped),
                };
          }),
          activePath: s.activePath ? remapPath(s.activePath, path, next) : null,
          renaming: null,
        }));
        await get().refreshTree();
        persistTabs();
        get().pushToast("Renamed");
      } catch (e) {
        set({ renaming: null });
        get().pushToast(`Rename failed: ${errorText(e)}`, "warn");
      }
    },

    async deleteEntry(path) {
      const vault = get().vault;
      if (!vault) return;
      try {
        // Finish pending saves first, or a late one would recreate the note.
        await settle();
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
        get().pushToast(`Delete failed: ${errorText(e)}`, "warn");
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
      if (switching) return;
      switching = true;
      let picked: string | null = null;
      try {
        picked = await api.pickFolder(get().vault);
      } catch (e) {
        get().pushToast(`Could not show the folder picker: ${errorText(e)}`, "warn");
      } finally {
        switching = false;
      }
      if (picked) await get().openVault(picked);
    },

    async openVault(path) {
      if (switching) return false;
      switching = true;
      try {
        if (!(await settle())) {
          get().pushToast("Some changes could not be saved, so the folder was not changed", "warn");
          return false;
        }
        const previous = get().vault;
        const info = await api.openVault(path);
        if (info.path === previous) {
          set({ tree: info.tree });
          get().pushToast(`${info.name} is already open`);
          return true;
        }
        await showVault(info);
        if (!info.writable) {
          get().pushToast(`${info.name} is read-only: changes cannot be saved`, "warn");
        } else if (!info.notes && info.otherFiles) {
          get().pushToast(
            `No Markdown notes in ${info.name} yet. ${info.otherFiles} other ${info.otherFiles === 1 ? "file is" : "files are"} not shown`,
          );
        } else {
          get().pushToast(`Opened ${info.name}`);
        }
        return true;
      } catch (e) {
        // Whatever was open stays open.
        if (get().vault) get().pushToast(errorText(e), "warn");
        else set({ vaultNotice: errorText(e) });
        return false;
      } finally {
        switching = false;
      }
    },

    async openDefaultVault() {
      try {
        await get().openVault(await api.defaultVault());
      } catch (e) {
        get().pushToast(errorText(e), "warn");
      }
    },

    async reveal(path) {
      const vault = get().vault;
      if (!vault) return;
      await api.reveal(vault, path).catch((e) => get().pushToast(errorText(e), "warn"));
    },

    /** Pick up files other apps added, edited or removed. */
    async syncFromDisk() {
      const vault = get().vault;
      if (!vault || checkingDisk || switching) return;
      checkingDisk = true;
      try {
        await get().refreshTree();
        const idle = (t: Tab) => !t.dirty && !t.drawingDirty && !inflightSaves.has(t.path);
        const known = get()
          .tabs.filter(idle)
          .map(({ path, version }) => ({ path, version }));
        const changed = known.length ? await api.checkNotes(vault, known) : [];
        if (!changed.length || get().vault !== vault) return;
        const versions = new Map(known.map((k) => [k.path, k.version]));
        const files = new Map(changed.map((c) => [c.path, c.file]));
        set((s) => {
          // Anything edited meanwhile keeps its text; saving makes a conflict copy.
          const applies = (t: Tab) =>
            files.has(t.path) && idle(t) && versions.get(t.path) === t.version;
          const tabs = s.tabs
            .filter((t) => !(applies(t) && !files.get(t.path)))
            .map((t) => {
              const file = applies(t) ? files.get(t.path) : null;
              return file
                ? {
                    ...t,
                    content: file.content,
                    savedContent: file.content,
                    version: file.version,
                    rev: t.rev + 1,
                  }
                : t;
            });
          const activePath = tabs.some((t) => t.path === s.activePath)
            ? s.activePath
            : tabs[0]?.path ?? null;
          return { tabs, activePath };
        });
        persistTabs();
        void get().refreshStats();
      } catch {
        /* the next save or tree refresh reports real problems */
      } finally {
        checkingDisk = false;
      }
    },
  };
});

/** Backward-compatible alias used by E2E and perf hooks. */
export const useCairn = useNoteStore;

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function findFirstNote(tree: TreeNode[]): string | null {
  for (const n of tree) {
    if (n.isDir) {
      const inner = findFirstNote(n.children ?? []);
      if (inner) return inner;
    } else if (isNote(n.name)) return n.path;
  }
  return null;
}

export function flattenNotes(tree: TreeNode[]): { path: string; title: string; dir: string }[] {
  const out: { path: string; title: string; dir: string }[] = [];
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      if (n.isDir) walk(n.children ?? []);
      else if (isNote(n.name)) {
        const parts = n.path.split("/");
        out.push({
          path: n.path,
          title: titleOf(n.path),
          dir: parts.slice(0, -1).join("/"),
        });
      }
    }
  };
  walk(tree);
  return out;
}
