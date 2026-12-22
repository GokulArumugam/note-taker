import { useEffect } from "react";
import clsx from "clsx";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { useNoteStore } from "./lib/store";
import { isTauri } from "./lib/api";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { Editor } from "./components/Editor";
import { CanvasPane } from "./components/CanvasPane";
import { StatusBar } from "./components/StatusBar";
import { SplitDivider } from "./components/SplitDivider";
import { CommandPalette } from "./components/CommandPalette";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { SettingsModal } from "./components/SettingsModal";
import { EmptyState } from "./components/EmptyState";
import { Toasts } from "./components/Toasts";
import { Logo } from "./components/Logo";

export default function App() {
  const booted = useNoteStore((s) => s.booted);
  const bootError = useNoteStore((s) => s.bootError);
  const boot = useNoteStore((s) => s.boot);
  const activePath = useNoteStore((s) => s.activePath);
  const sidebarOpen = useNoteStore((s) => s.sidebarOpen);
  const canvasOpen = useNoteStore((s) => s.canvasOpen);
  const focusMode = useNoteStore((s) => s.focusMode);
  const split = useNoteStore((s) => s.split);
  const vault = useNoteStore((s) => s.vault);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const state = useNoteStore.getState();

      if (mod && key === "k") {
        e.preventDefault();
        state.setPalette(true);
        return;
      }
      if (mod && key === ",") {
        e.preventDefault();
        state.setSettingsOpen(!state.settingsOpen);
        return;
      }
      if (mod && key === "o") {
        e.preventDefault();
        void state.changeVault();
        return;
      }
      if (mod && key === "n") {
        e.preventDefault();
        if (e.shiftKey) void state.createFolder();
        else void state.createNote();
        return;
      }
      if (mod && key === "s") {
        e.preventDefault();
        window.dispatchEvent(new Event("notetaker:flush-editor"));
        if (state.activePath) void state.saveTab(state.activePath);
        return;
      }
      if (mod && key === "w") {
        e.preventDefault();
        window.dispatchEvent(new Event("notetaker:flush-editor"));
        if (state.activePath) void state.closeTab(state.activePath);
        return;
      }
      if (mod && key === "1") {
        e.preventDefault();
        state.toggleSidebar();
        return;
      }
      if (mod && key === "2") {
        e.preventDefault();
        state.toggleCanvas();
        return;
      }
      if (mod && key === "3") {
        e.preventDefault();
        state.setSplit(0.46);
        return;
      }
      if (mod && e.shiftKey && key === "f") {
        e.preventDefault();
        state.toggleFocus();
        return;
      }
      if (mod && e.shiftKey && key === "l") {
        e.preventDefault();
        state.toggleTheme();
        return;
      }
      if (
        mod &&
        (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd")
      ) {
        e.preventDefault();
        if (document.activeElement?.closest("[data-canvas-host]")) {
          window.dispatchEvent(
            new CustomEvent("notetaker:canvas-zoom", { detail: { action: "in" } }),
          );
        } else {
          state.setEditorFontSize(state.editorFontSize + 1);
        }
        return;
      }
      if (
        mod &&
        (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract")
      ) {
        e.preventDefault();
        if (document.activeElement?.closest("[data-canvas-host]")) {
          window.dispatchEvent(
            new CustomEvent("notetaker:canvas-zoom", { detail: { action: "out" } }),
          );
        } else {
          state.setEditorFontSize(state.editorFontSize - 1);
        }
        return;
      }
      if (mod && (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")) {
        e.preventDefault();
        if (document.activeElement?.closest("[data-canvas-host]")) {
          window.dispatchEvent(
            new CustomEvent("notetaker:canvas-zoom", { detail: { action: "reset" } }),
          );
        } else {
          state.setEditorFontSize(15);
        }
        return;
      }
      if (e.ctrlKey && key === "tab") {
        e.preventDefault();
        const { tabs, activePath: active } = state;
        if (tabs.length < 2) return;
        const idx = Math.max(0, tabs.findIndex((t) => t.path === active));
        const next = e.shiftKey
          ? (idx - 1 + tabs.length) % tabs.length
          : (idx + 1) % tabs.length;
        state.activate(tabs[next].path);
        return;
      }
      if (key === "escape") {
        if (state.settingsOpen) state.setSettingsOpen(false);
        else if (state.paletteOpen) state.setPalette(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const flush = () => {
      window.dispatchEvent(new Event("notetaker:flush-editor"));
      void useNoteStore.getState().flushAll();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const onFocus = () => void useNoteStore.getState().syncFromDisk();
    window.addEventListener("blur", flush);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", flush);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    let warned = false;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const win = getCurrentWindow();
        const fn = await win.onCloseRequested(async (event) => {
          event.preventDefault();
          window.dispatchEvent(new Event("notetaker:flush-editor"));
          const store = useNoteStore.getState();
          await store.flushAll();
          const unsaved = useNoteStore
            .getState()
            .tabs.some((t) => t.dirty || t.drawingDirty);
          if (unsaved && !warned) {
            warned = true;
            store.pushToast("Some changes could not be saved. Quit again to discard them.", "warn");
            return;
          }
          await win.destroy();
        });
        if (cancelled) fn();
        else unlisten = fn;
      } catch {
        /* running in browser */
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    const unlisten = import("@tauri-apps/api/event").then(({ listen }) =>
      listen("menu:open-folder", () => void useNoteStore.getState().changeVault()),
    );
    return () => void unlisten.then((stop) => stop());
  }, []);

  if (!booted) {
    return (
      <div className="boot">
        <Logo className="mark" />
        <div className="boot-text">Opening Note Taker</div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="boot">
        <AlertTriangle size={26} style={{ color: "var(--amber)" }} />
        <div className="boot-text" style={{ maxWidth: 420, textAlign: "center" }}>
          Could not start Note Taker
          <div style={{ marginTop: 8, color: "var(--text-faint)", lineHeight: 1.6 }}>{bootError}</div>
        </div>
        <div className="empty-actions">
          <button className="btn primary" onClick={() => void boot()}>
            <RotateCcw size={13} /> Retry
          </button>
        </div>
      </div>
    );
  }

  const showCanvas = canvasOpen && !focusMode && !!activePath;

  return (
    <div
      className={clsx("app", {
        "sidebar-closed": !sidebarOpen,
        "focus-mode": focusMode,
      })}
    >
      <Sidebar />
      <main className="main">
        <TabBar />
        <div className="workspace">
          {activePath ? <Editor key={vault} /> : <EmptyState mode={vault ? "no-tabs" : "no-vault"} />}
          {showCanvas && (
            <>
              <SplitDivider />
              <CanvasPane key={vault} widthPct={split * 100} />
            </>
          )}
        </div>
        <StatusBar />
      </main>
      <CommandPalette />
      <ConfirmDialog />
      <SettingsModal />
      <Toasts />
    </div>
  );
}
