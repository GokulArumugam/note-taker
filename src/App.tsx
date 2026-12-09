import { useEffect } from "react";
import clsx from "clsx";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { useCairn } from "./lib/store";
import { isTauri } from "./lib/api";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { Editor } from "./components/Editor";
import { CanvasPane } from "./components/CanvasPane";
import { StatusBar } from "./components/StatusBar";
import { SplitDivider } from "./components/SplitDivider";
import { CommandPalette } from "./components/CommandPalette";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { EmptyState } from "./components/EmptyState";
import { Toasts } from "./components/Toasts";
import { Logo } from "./components/Logo";

export default function App() {
  const booted = useCairn((s) => s.booted);
  const bootError = useCairn((s) => s.bootError);
  const boot = useCairn((s) => s.boot);
  const activePath = useCairn((s) => s.activePath);
  const sidebarOpen = useCairn((s) => s.sidebarOpen);
  const canvasOpen = useCairn((s) => s.canvasOpen);
  const focusMode = useCairn((s) => s.focusMode);
  const split = useCairn((s) => s.split);
  const vault = useCairn((s) => s.vault);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const state = useCairn.getState();

      if (mod && key === "k") {
        e.preventDefault();
        state.setPalette(true);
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
        if (state.paletteOpen) state.setPalette(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const flush = () => {
      window.dispatchEvent(new Event("notetaker:flush-editor"));
      void useCairn.getState().flushAll();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("blur", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const win = getCurrentWindow();
        const fn = await win.onCloseRequested(async (event) => {
          event.preventDefault();
          window.dispatchEvent(new Event("notetaker:flush-editor"));
          await useCairn.getState().flushAll();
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
        <div className="boot-text" style={{ textTransform: "none", maxWidth: 420, textAlign: "center" }}>
          Could not open the vault
          <div style={{ marginTop: 8, color: "var(--text-faint)", lineHeight: 1.7 }}>{bootError}</div>
        </div>
        <div className="empty-actions">
          <button className="btn primary" onClick={() => void boot()}>
            <RotateCcw size={12} /> Retry
          </button>
          <button className="btn" onClick={() => void useCairn.getState().changeVault()}>
            Choose a folder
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
          {activePath ? <Editor /> : <EmptyState mode={vault ? "no-tabs" : "no-vault"} />}
          {showCanvas && (
            <>
              <SplitDivider />
              <CanvasPane widthPct={split * 100} />
            </>
          )}
        </div>
        <StatusBar />
      </main>
      <CommandPalette />
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}
