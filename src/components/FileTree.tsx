import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Copy,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Trash2,
  ExternalLink,
} from "lucide-react";
import type { TreeNode } from "../lib/types";
import { useCairn } from "../lib/store";
import { dirOf, titleOf } from "../lib/format";
import { fuzzyScore } from "../lib/fuzzy";
import { ContextMenu, type MenuAction } from "./ContextMenu";
import { api } from "../lib/api";

interface Props {
  nodes: TreeNode[];
  depth?: number;
  filter: string;
  expanded: Set<string>;
  toggleFolder: (path: string) => void;
  forceOpen: boolean;
}

function filterNodes(nodes: TreeNode[], filter: string): TreeNode[] {
  if (!filter.trim()) return nodes;
  const out: TreeNode[] = [];
  for (const n of nodes) {
    if (n.isDir) {
      const children = filterNodes(n.children ?? [], filter);
      if (children.length || fuzzyScore(filter, n.name) !== null) {
        out.push({ ...n, children });
      }
    } else if (fuzzyScore(filter, n.name) !== null || fuzzyScore(filter, n.path) !== null) {
      out.push(n);
    }
  }
  return out;
}

export function FileTree({ nodes, depth = 0, filter, expanded, toggleFolder, forceOpen }: Props) {
  const activePath = useCairn((s) => s.activePath);
  const tabs = useCairn((s) => s.tabs);
  const renaming = useCairn((s) => s.renaming);
  const openNote = useCairn((s) => s.openNote);
  const createNote = useCairn((s) => s.createNote);
  const createFolder = useCairn((s) => s.createFolder);
  const setRenaming = useCairn((s) => s.setRenaming);
  const renameEntry = useCairn((s) => s.renameEntry);
  const requestDelete = useCairn((s) => s.requestDelete);
  const [menu, setMenu] = useState<{ x: number; y: number; node: TreeNode } | null>(null);

  const dirty = useMemo(
    () => new Set(tabs.filter((t) => t.dirty || t.drawingDirty).map((t) => t.path)),
    [tabs],
  );

  const visible = useMemo(() => filterNodes(nodes, filter), [nodes, filter]);

  if (!visible.length) {
    if (depth === 0) {
      return (
        <div className="tree-empty">
          {filter ? (
            <>No notes match “{filter}”.</>
          ) : (
            <>
              This vault is empty.
              <br />
              Press ⌘N to start a note.
            </>
          )}
        </div>
      );
    }
    return null;
  }

  return (
    <>
      {visible.map((node) => {
        const isOpen = forceOpen || expanded.has(node.path);
        const isActive = activePath === node.path;
        const isRenaming = renaming === node.path;
        const indent = 6 + depth * 13;

        return (
          <div key={node.path}>
            <div
              className={`tree-row${node.isDir ? " folder" : ""}${isOpen ? " open" : ""}${isActive ? " active" : ""}`}
              style={{ paddingLeft: indent }}
              data-path={node.path}
              onClick={() => {
                if (node.isDir) toggleFolder(node.path);
                else void openNote(node.path);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, node });
              }}
              onDoubleClick={() => {
                if (!node.isDir) setRenaming(node.path);
              }}
              role="treeitem"
              aria-selected={isActive}
            >
              {node.isDir ? (
                <>
                  <span className={`twisty${isOpen ? " open" : ""}`}>
                    <ChevronRight size={12} strokeWidth={2} />
                  </span>
                  <span className="tree-icon">
                    {isOpen ? <FolderOpen size={13} strokeWidth={1.6} /> : <Folder size={13} strokeWidth={1.6} />}
                  </span>
                </>
              ) : (
                <>
                  <span className="twisty" />
                  <span className="tree-icon">
                    <FileText size={12.5} strokeWidth={1.6} />
                  </span>
                </>
              )}

              {isRenaming ? (
                <RenameRow
                  initial={node.isDir ? node.name : titleOf(node.path)}
                  onDone={(value, cancelled) => {
                    if (cancelled) setRenaming(null);
                    else void renameEntry(node.path, value);
                  }}
                />
              ) : (
                <span className="tree-label">{node.isDir ? node.name : titleOf(node.path)}</span>
              )}

              {!node.isDir && dirty.has(node.path) && !isRenaming && <span className="dirty-dot" />}
              {node.isDir && !isRenaming && (
                <span className="row-actions">
                  <button
                    className="icon-btn"
                    title="New note in this folder"
                    onClick={(e) => {
                      e.stopPropagation();
                      void createNote(node.path);
                    }}
                  >
                    <FilePlus2 size={11.5} />
                  </button>
                </span>
              )}
            </div>

            {node.isDir && isOpen && node.children && (
              <FileTree
                nodes={node.children}
                depth={depth + 1}
                filter={filter}
                expanded={expanded}
                toggleFolder={toggleFolder}
                forceOpen={forceOpen}
              />
            )}
          </div>
        );
      })}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItemsFor(menu.node)}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );

  function menuItemsFor(node: TreeNode): MenuAction[] {
    if (node.isDir) {
      return [
        { label: "New note here", icon: FilePlus2, onClick: () => void createNote(node.path) },
        { label: "New folder here", icon: FolderPlus, onClick: () => void createFolder(node.path) },
        { label: "Rename", icon: Pencil, separator: true, onClick: () => setRenaming(node.path) },
        {
          label: "Reveal in Finder",
          icon: ExternalLink,
          onClick: () => void api.reveal(useCairn.getState().vault ?? "", node.path),
        },
        {
          label: "Move to trash",
          icon: Trash2,
          danger: true,
          separator: true,
          onClick: () => requestDelete(node.path),
        },
      ];
    }
    return [
      { label: "Rename", icon: Pencil, onClick: () => setRenaming(node.path) },
      {
        label: "Copy path",
        icon: Copy,
        onClick: () => void navigator.clipboard.writeText(node.path),
      },
      {
        label: "Reveal in Finder",
        icon: ExternalLink,
        onClick: () => void api.reveal(useCairn.getState().vault ?? "", node.path),
      },
      {
        label: "Move to trash",
        icon: Trash2,
        danger: true,
        separator: true,
        onClick: () => requestDelete(node.path),
      },
    ];
  }
}

function RenameRow({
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
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const finish = (cancel: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(value, cancel);
  };

  return (
    <input
      ref={ref}
      className="rename-input"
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
