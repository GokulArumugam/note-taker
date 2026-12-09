import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Columns2,
  FilePlus2,
  FileText,
  FolderOpen,
  FolderPlus,
  Maximize2,
  Moon,
  Search,
  Sparkles,
  Sun,
  FolderSearch,
} from "lucide-react";
import { useCairn, flattenNotes } from "../lib/store";
import { fuzzyScore, highlightRanges } from "../lib/fuzzy";
import { api } from "../lib/api";
import type { SearchHit } from "../lib/types";

function cleanSnippet(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#*_`>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface Item {
  key: string;
  title: string;
  sub?: string;
  section: string;
  icon: typeof FileText;
  tail?: string;
  run: () => void;
}

function Highlight({ text, query }: { text: string; query: string }) {
  const ranges = highlightRanges(query, text);
  if (!ranges.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let at = 0;
  ranges.forEach(([from, to], i) => {
    if (from > at) out.push(text.slice(at, from));
    out.push(
      <span key={i} style={{ color: "var(--accent)" }}>
        {text.slice(from, to)}
      </span>,
    );
    at = to;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

export function CommandPalette() {
  const open = useCairn((s) => s.paletteOpen);
  const setPalette = useCairn((s) => s.setPalette);
  const tree = useCairn((s) => s.tree);
  const tabs = useCairn((s) => s.tabs);
  const vault = useCairn((s) => s.vault);
  const theme = useCairn((s) => s.theme);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const notes = useMemo(() => flattenNotes(tree), [tree]);
  const recent = useMemo(
    () => tabs.map((t) => t.path).filter((p) => notes.some((n) => n.path === p)),
    [tabs, notes],
  );

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelected(0);
    setHits([]);
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      void api
        .search(vault ?? "", q)
        .then((r) => {
          if (!cancelled) setHits(r);
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query, open, vault]);

  const items = useMemo<Item[]>(() => {
    const q = query.trim();
    const out: Item[] = [];
    const push = (item: Item) => out.push(item);
    const close = () => setPalette(false);

    if (!q) {
      const recentSet = new Set(recent);
      const ordered = [
        ...recent.map((p) => notes.find((n) => n.path === p)!).filter(Boolean),
        ...notes.filter((n) => !recentSet.has(n.path)).slice(0, 9),
      ];
      ordered.slice(0, 12).forEach((n) => {
        push({
          key: `note:${n.path}`,
          title: n.title,
          sub: n.dir || "vault root",
          section: recentSet.has(n.path) ? "Recent notes" : "All notes",
          icon: FileText,
          run: () => {
            close();
            void useCairn.getState().openNote(n.path);
          },
        });
      });
    } else {
      const scored = notes
        .map((n) => {
          const s = Math.max(
            fuzzyScore(q, n.title) ?? -Infinity,
            (fuzzyScore(q, n.dir) ?? -Infinity) - 20,
          );
          return { n, s };
        })
        .filter((x) => Number.isFinite(x.s))
        .sort((a, b) => b.s - a.s)
        .slice(0, 8);
      const seen = new Set<string>();
      scored.forEach(({ n }) => {
        seen.add(n.path);
        push({
          key: `note:${n.path}`,
          title: n.title,
          sub: n.dir || "vault root",
          section: "Notes",
          icon: FileText,
          run: () => {
            close();
            void useCairn.getState().openNote(n.path);
          },
        });
      });
      hits
        .filter((h) => !seen.has(h.path))
        .slice(0, 6)
        .forEach((h) => {
          push({
            key: `hit:${h.path}`,
            title: h.title,
            sub: cleanSnippet(h.snippet),
            section: "In note text",
            icon: Search,
            run: () => {
              close();
              void useCairn.getState().openNote(h.path);
            },
          });
        });
    }

    const commands: Omit<Item, "section">[] = [
      {
        key: "cmd:new",
        title: "New note",
        icon: FilePlus2,
        tail: "⌘N",
        run: () => {
          close();
          void useCairn.getState().createNote();
        },
      },
      {
        key: "cmd:newfolder",
        title: "New folder",
        icon: FolderPlus,
        tail: "⌘⇧N",
        run: () => {
          close();
          void useCairn.getState().createFolder();
        },
      },
      {
        key: "cmd:canvas",
        title: "Toggle canvas",
        icon: Columns2,
        tail: "⌘2",
        run: () => {
          close();
          useCairn.getState().toggleCanvas();
        },
      },
      {
        key: "cmd:focus",
        title: "Focus mode",
        icon: Maximize2,
        tail: "⌘⇧F",
        run: () => {
          close();
          useCairn.getState().toggleFocus();
        },
      },
      {
        key: "cmd:theme",
        title: theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
        icon: theme === "dark" ? Sun : Moon,
        tail: "⌘⇧L",
        run: () => {
          close();
          useCairn.getState().toggleTheme();
        },
      },
      {
        key: "cmd:vault",
        title: "Open another folder…",
        icon: FolderOpen,
        run: () => {
          close();
          void useCairn.getState().changeVault();
        },
      },
      {
        key: "cmd:reveal",
        title: "Reveal vault in Finder",
        icon: FolderSearch,
        run: () => {
          close();
          void api.reveal(vault ?? "", "");
        },
      },
    ];

    const matchedCommands = q
      ? commands.filter((c) => fuzzyScore(q, c.title) !== null)
      : commands;
    matchedCommands.forEach((c) =>
      push({ ...c, section: "Commands" }),
    );

    return out;
  }, [query, notes, recent, hits, theme, setPalette, vault]);

  useEffect(() => {
    setSelected((s) => Math.min(s, Math.max(0, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${selected}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const run = (item: Item) => item.run();

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setPalette(false);
          }}
        >
          <motion.div
            className="palette"
            initial={{ opacity: 0, scale: 0.975, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: -4 }}
            transition={{ duration: 0.19, ease: [0.22, 1, 0.36, 1] }}
            role="dialog"
            aria-label="Quick open"
          >
            <div className="palette-input-row">
              <Search size={15} strokeWidth={1.8} />
              <input
                ref={inputRef}
                className="palette-input"
                placeholder="Search notes, or type a command…"
                value={query}
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelected(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSelected((s) => (items.length ? (s + 1) % items.length : 0));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSelected((s) => (items.length ? (s - 1 + items.length) % items.length : 0));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const item = items[selected];
                    if (item) run(item);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setPalette(false);
                  }
                }}
              />
              <span className="kbd">esc</span>
            </div>

            <div className="palette-list" ref={listRef}>
              {items.length === 0 && (
                <div className="palette-empty">
                  No notes or commands match “{query}”.
                  <br />
                  Press ⌘N to start a new note instead.
                </div>
              )}
              {items.map((item, i) => {
                const Icon = item.icon;
                const showSection = i === 0 || items[i - 1].section !== item.section;
                return (
                  <div key={item.key}>
                    {showSection && <div className="palette-section">{item.section}</div>}
                    <div
                      className={`palette-item${i === selected ? " selected" : ""}`}
                      data-idx={i}
                      onMouseEnter={() => setSelected(i)}
                      onClick={() => run(item)}
                    >
                      <Icon size={14} strokeWidth={1.7} className="palette-icon" />
                      <div className="palette-main">
                        <div className="palette-title">
                          <Highlight text={item.title} query={query} />
                        </div>
                        {item.sub && <div className="palette-sub">{item.sub}</div>}
                      </div>
                      {item.tail ? (
                        <span className="kbd">{item.tail}</span>
                      ) : (
                        <ArrowRight size={12} className="palette-enter" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="palette-foot">
              <span>
                <span className="kbd">↑↓</span> move
              </span>
              <span>
                <span className="kbd">↵</span> open
              </span>
              <span>
                <span className="kbd">esc</span> close
              </span>
              <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Sparkles size={10} /> {notes.length} notes indexed
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
