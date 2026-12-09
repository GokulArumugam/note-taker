import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Columns2,
  FilePlus2,
  Maximize2,
  PanelLeftOpen,
  Search,
  Trash2,
  ExternalLink,
  X,
  XCircle,
} from "lucide-react";
import { useCairn } from "../lib/store";
import { titleOf } from "../lib/format";
import { ContextMenu, type MenuAction } from "./ContextMenu";
import { api } from "../lib/api";

export function TabBar() {
  const tabs = useCairn((s) => s.tabs);
  const activePath = useCairn((s) => s.activePath);
  const sidebarOpen = useCairn((s) => s.sidebarOpen);
  const canvasOpen = useCairn((s) => s.canvasOpen);
  const focusMode = useCairn((s) => s.focusMode);
  const activate = useCairn((s) => s.activate);
  const closeTab = useCairn((s) => s.closeTab);
  const closeOthers = useCairn((s) => s.closeOthers);
  const createNote = useCairn((s) => s.createNote);
  const toggleSidebar = useCairn((s) => s.toggleSidebar);
  const toggleCanvas = useCairn((s) => s.toggleCanvas);
  const toggleFocus = useCairn((s) => s.toggleFocus);
  const setPalette = useCairn((s) => s.setPalette);
  const requestDelete = useCairn((s) => s.requestDelete);
  const renameEntry = useCairn((s) => s.renameEntry);
  const [menu, setMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!activePath) return;
    const el = scrollRef.current?.querySelector(
      `[data-tab="${CSS.escape(activePath)}"]`,
    ) as HTMLElement | null;
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath]);

  return (
    <div className="tabbar" data-tauri-drag-region>
      {!sidebarOpen && (
        <button
          className="icon-btn"
          title="Show sidebar  ⌘1"
          onClick={toggleSidebar}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <PanelLeftOpen size={13} />
        </button>
      )}
      <div className="tabbar-tabs" ref={scrollRef} data-tauri-drag-region>
        <AnimatePresence initial={false}>
          {tabs.map((tab) => {
            const active = tab.path === activePath;
            return (
              <motion.div
                key={tab.path}
                layout="position"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3, transition: { duration: 0.1 } }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className={`tab${active ? " active" : ""}`}
                data-tab={tab.path}
                onClick={() => activate(tab.path)}
                onAuxClick={(e) => {
                  if (e.button === 1) void closeTab(tab.path);
                }}
                onDoubleClick={() => setRenaming(tab.path)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, path: tab.path });
                }}
                role="tab"
                aria-selected={active}
                title={tab.path}
              >
                {renaming === tab.path ? (
                  <TabRename
                    initial={titleOf(tab.path)}
                    onDone={(value, cancelled) => {
                      if (cancelled) setRenaming(null);
                      else void renameEntry(tab.path, value);
                    }}
                  />
                ) : (
                  <span className="tab-title">{tab.title}</span>
                )}
                {tab.dirty || tab.drawingDirty ? <span className="tab-dot" /> : null}
                <button
                  className="tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(tab.path);
                  }}
                  title="Close tab  ⌘W"
                >
                  <X size={11} />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
        <button
          className="tab-new"
          title="New note  ⌘N"
          onClick={() => void createNote()}
        >
          <FilePlus2 size={13} />
        </button>
      </div>

      <div className="tabbar-actions">
        <button className="icon-btn" title="Quick open  ⌘K" onClick={() => setPalette(true)}>
          <Search size={13} />
        </button>
        <button
          className={`icon-btn${canvasOpen ? " active" : ""}`}
          title="Toggle canvas  ⌘2"
          onClick={toggleCanvas}
        >
          <Columns2 size={13} />
        </button>
        <button
          className={`icon-btn${focusMode ? " active" : ""}`}
          title="Focus mode  ⌘⇧F"
          onClick={toggleFocus}
        >
          <Maximize2 size={12.5} />
        </button>
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={[
            { label: "Close", icon: X, shortcut: "⌘W", onClick: () => void closeTab(menu.path) },
            { label: "Close others", icon: XCircle, onClick: () => void closeOthers(menu.path) },
            { label: "Rename", shortcut: "Double-click", onClick: () => setRenaming(menu.path) },
            {
              label: "Reveal in Finder",
              icon: ExternalLink,
              separator: true,
              onClick: () => void api.reveal(useCairn.getState().vault ?? "", menu.path),
            },
            {
              label: "Move to trash",
              icon: Trash2,
              danger: true,
              separator: true,
              onClick: () => requestDelete(menu.path),
            },
          ] satisfies MenuAction[]}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function TabRename({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (value: string, cancelled: boolean) => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = (cancel: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(value, cancel);
  };

  return (
    <input
      ref={ref}
      className="tab-rename"
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(cancelled.current)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(false);
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancelled.current = true;
          finish(true);
        }
      }}
    />
  );
}
