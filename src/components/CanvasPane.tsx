import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Circle,
  Diamond,
  Download,
  Eraser,
  Hand,
  LayoutGrid,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  Scan,
  Spline,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { CanvasEngine, type TextEditRequest } from "../canvas/engine";
import { FILL_SWATCHES, PALETTE, STROKE_SWATCHES, color } from "../canvas/palette";
import type { ElementStyle, ElementType, Tool } from "../lib/types";
import { useNoteStore } from "../lib/store";
import { api } from "../lib/api";
import { titleOf } from "../lib/format";
import {
  ASSET_CATEGORIES,
  searchAssets,
  type AssetCategory,
  type AssetDef,
} from "../assets/assets";
import { AssetGlyph } from "../assets/AssetGlyph";

const TOOLS: {
  id: Tool;
  icon: typeof MousePointer2;
  label: string;
  kbd: string;
  secondary?: boolean;
}[] = [
  { id: "select", icon: MousePointer2, label: "Select", kbd: "V" },
  { id: "hand", icon: Hand, label: "Pan", kbd: "H" },
  { id: "draw", icon: Pencil, label: "Pen", kbd: "P" },
  { id: "rect", icon: Square, label: "Rectangle", kbd: "R" },
  { id: "ellipse", icon: Circle, label: "Ellipse", kbd: "O" },
  { id: "diamond", icon: Diamond, label: "Diamond", kbd: "D" },
  { id: "arrow", icon: ArrowUpRight, label: "Arrow", kbd: "A" },
  { id: "curveArrow", icon: Spline, label: "Curved arrow", kbd: "C" },
  { id: "text", icon: Type, label: "Text", kbd: "T" },
  { id: "eraser", icon: Eraser, label: "Eraser", kbd: "E", secondary: true },
];

const WIDTHS = [1.6, 2.4, 3.6, 5.2];

export function CanvasPane({ widthPct }: { widthPct: number }) {
  const activePath = useNoteStore((s) => s.activePath);
  const theme = useNoteStore((s) => s.theme);
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const boundPathRef = useRef<string | null>(null);

  const [tool, setTool] = useState<Tool>("select");
  const toolRef = useRef<Tool>("select");
  const [style, setStyle] = useState<ElementStyle>({
    stroke: "ink",
    fill: "none",
    strokeWidth: 2.4,
    opacity: 1,
  });
  const styleRef = useRef(style);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [selCount, setSelCount] = useState(0);
  const [selType, setSelType] = useState<ElementType | null>(null);
  const [elementCount, setElementCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [textEdit, setTextEdit] = useState<TextEditRequest | null>(null);
  const textEditRef = useRef<TextEditRequest | null>(null);
  const [textValue, setTextValue] = useState("");
  const textValueRef = useRef("");
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const textShellRef = useRef<HTMLDivElement>(null);
  const [assetsOpen, setAssetsOpen] = useState(false);

  toolRef.current = tool;
  styleRef.current = style;

  const setTextEditBoth = (req: TextEditRequest | null) => {
    textEditRef.current = req;
    setTextEdit(req);
    if (req) {
      setTextValue(req.text);
      textValueRef.current = req.text;
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new CanvasEngine(canvas, {
      theme: useNoteStore.getState().theme,
      style: styleRef.current,
      tool: toolRef.current,
      callbacks: {
        onChange: (path, doc) => {
          if (path === boundPathRef.current) {
            setElementCount(doc.elements.length);
          }
          useNoteStore.getState().setDrawing(path, doc);
        },
        onSelection: (count, _canResize, selectedStyle, selectedType) => {
          setSelCount(count);
          setSelType(count === 1 ? selectedType : null);
          if (selectedStyle) {
            setStyle(selectedStyle);
            styleRef.current = selectedStyle;
            engineRef.current?.adoptStyle(selectedStyle);
          }
        },
        onHistory: (h) => setHistory(h),
        onTextEdit: (req) => setTextEditBoth(req),
        onZoom: (z) => setZoom(z),
        onToolChange: (t) => {
          setTool(t);
          toolRef.current = t;
        },
      },
    });
    engineRef.current = engine;
    const hooksEnabled =
      import.meta.env.DEV ||
      (window as unknown as Record<string, unknown>).__CAIRN_HOOKS === true;
    if (hooksEnabled) {
      (window as unknown as Record<string, unknown>).__canvasEngine = engine;
    }
    const path = useNoteStore.getState().activePath;
    boundPathRef.current = path;
    const tab = useNoteStore.getState().tabs.find((t) => t.path === path);
    engine.setDoc(path, tab?.drawing ?? null);
    setElementCount(tab?.drawing?.elements.length ?? 0);
    const onCanvasZoom = (ev: Event) => {
      const detail = (ev as CustomEvent<{ action: "in" | "out" | "reset" }>).detail;
      if (!detail) return;
      if (detail.action === "in") engine.zoomBy(1.2);
      else if (detail.action === "out") engine.zoomBy(1 / 1.2);
      else engine.setZoom(1);
    };
    const onFlush = () => engine.flushPersist();
    window.addEventListener("notetaker:canvas-zoom", onCanvasZoom);
    window.addEventListener("notetaker:flush-editor", onFlush);
    return () => {
      window.removeEventListener("notetaker:canvas-zoom", onCanvasZoom);
      window.removeEventListener("notetaker:flush-editor", onFlush);
      if (textEditRef.current) {
        engine.commitText(textEditRef.current.id, textValueRef.current);
      }
      engine.flushPersist();
      engine.destroy();
      engineRef.current = null;
      boundPathRef.current = null;
    };
  }, []);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const prevPath = boundPathRef.current;
    if (prevPath === activePath) return;
    if (textEditRef.current) {
      engine.commitText(textEditRef.current.id, textValueRef.current);
      textEditRef.current = null;
      setTextEdit(null);
    }
    if (prevPath !== null) {
      engine.flushPersist();
      void useNoteStore.getState().saveTab(prevPath);
    }
    boundPathRef.current = activePath;
    const tab = useNoteStore.getState().tabs.find((t) => t.path === activePath);
    engine.setDoc(activePath, tab?.drawing ?? null);
    setElementCount(tab?.drawing?.elements.length ?? 0);
  }, [activePath]);

  useEffect(() => {
    engineRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    engineRef.current?.setTool(tool);
  }, [tool]);

  useEffect(() => {
    const el = textAreaRef.current;
    if (!el || !textEdit) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, textEdit.height)}px`;
  }, [textEdit]);

  const chooseTool = (t: Tool) => {
    setTool(t);
    toolRef.current = t;
    engineRef.current?.setTool(t);
    if (t !== "select" && t !== "hand") {
      engineRef.current?.clearSelection();
    }
    hostRef.current?.focus({ preventScroll: true });
    if (t !== "select") setAssetsOpen(false);
  };

  const applyStyle = (patch: Partial<ElementStyle>) => {
    const next = { ...styleRef.current, ...patch };
    setStyle(next);
    styleRef.current = next;
    engineRef.current?.setStyle(next);
  };

  const commitText = (cancel = false) => {
    const req = textEditRef.current;
    if (!req) return;
    const engine = engineRef.current;
    textEditRef.current = null;
    setTextEdit(null);
    if (!engine) return;
    if (cancel) engine.cancelText();
    else engine.commitText(req.id, textValueRef.current);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLInputElement
    )
      return;
    const key = e.key;
    const lower = key.toLowerCase();

    if (e.metaKey || e.ctrlKey) {
      if (lower === "z") {
        e.preventDefault();
        if (e.shiftKey) engineRef.current?.redo();
        else engineRef.current?.undo();
        return;
      }
      if (lower === "a") {
        e.preventDefault();
        engineRef.current?.selectAll();
        return;
      }
      if (lower === "d") {
        e.preventDefault();
        engineRef.current?.duplicateSelection();
        return;
      }
      if (lower === "0") {
        e.preventDefault();
        engineRef.current?.setZoom(1);
        return;
      }
      return;
    }

    if (key === " ") {
      e.preventDefault();
      engineRef.current?.setSpaceHeld(true);
      return;
    }
    if (key === "Backspace" || key === "Delete") {
      if (selCount > 0) {
        e.preventDefault();
        engineRef.current?.deleteSelection();
      }
      return;
    }
    if (key === "Escape") {
      if (assetsOpen) {
        setAssetsOpen(false);
        return;
      }
      engineRef.current?.clearSelection();
      chooseTool("select");
      return;
    }
    if (key === "!" || (key === "1" && e.shiftKey)) {
      e.preventDefault();
      engineRef.current?.zoomToFit();
      return;
    }

    const map: Record<string, Tool> = {
      v: "select",
      h: "hand",
      p: "draw",
      m: "draw",
      r: "rect",
      o: "ellipse",
      d: "diamond",
      a: "arrow",
      c: "curveArrow",
      l: "line",
      t: "text",
      e: "eraser",
    };
    if (map[lower]) {
      e.preventDefault();
      chooseTool(map[lower]);
    }
  };

  const paneSize = () => {
    const el = hostRef.current;
    return el ? { w: el.clientWidth, h: el.clientHeight } : { w: 600, h: 700 };
  };

  const placeAsset = (asset: AssetDef) => {
    const engine = engineRef.current;
    if (!engine) return;
    const { w, h } = paneSize();
    const n = engine.elements.filter((el) => el.type === "icon").length;
    const leftArea = Math.max(220, w - (assetsOpen ? 310 : 0));
    const sx = leftArea / 2 + ((n % 3) - 1) * 22;
    const sy = h / 2 + ((n % 2) - 0.5) * 30;
    engine.addAssetAtScreen(asset.id, sx, sy);
    hostRef.current?.focus({ preventScroll: true });
  };

  const showStyle =
    tool !== "text" &&
    !(selCount === 1 && (selType === "icon" || selType === "text")) &&
    (["draw", "rect", "ellipse", "diamond", "arrow", "curveArrow", "line"].includes(tool) ||
      selCount > 0);
  const showFill =
    ["rect", "ellipse", "diamond"].includes(tool) || selCount > 0;
  const showWidth = tool !== "text";

  return (
    <div
      className="canvas-pane"
      data-canvas-host
      ref={hostRef}
      tabIndex={0}
      style={{ width: `${widthPct}%` }}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => {
        if (e.key === " ") engineRef.current?.setSpaceHeld(false);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          engineRef.current?.setSpaceHeld(false);
        }
      }}
    >
      <canvas ref={canvasRef} />

      {elementCount === 0 && !textEdit && (
        <div className="canvas-empty">
          <Pencil size={18} strokeWidth={1.6} />
          <div>Diagram board</div>
          <small>P to draw · T to add text · or open Assets</small>
        </div>
      )}

      <div className="canvas-toolbar">
        {TOOLS.map((t, i) => {
          const Icon = t.icon;
          return (
            <div key={t.id} style={{ display: "contents" }}>
              {i === 3 && <div className="toolbar-sep" />}
              <button
                className={`tool-btn${tool === t.id ? " active" : ""}${t.secondary ? " secondary" : ""}`}
                onClick={() => chooseTool(t.id)}
                title={`${t.label}  ${t.kbd}`}
                aria-label={t.label}
              >
                <Icon size={14.5} strokeWidth={1.75} />
                <span className="kbd-tip">{t.label}</span>
              </button>
            </div>
          );
        })}
        <div className="toolbar-sep" />
        <button
          className="tool-btn"
          title="Undo  ⌘Z"
          onClick={() => engineRef.current?.undo()}
          disabled={!history.canUndo}
        >
          <Undo2 size={14} strokeWidth={1.75} />
        </button>
        <button
          className="tool-btn"
          title="Redo  ⌘⇧Z"
          onClick={() => engineRef.current?.redo()}
          disabled={!history.canRedo}
        >
          <Redo2 size={14} strokeWidth={1.75} />
        </button>
        {selCount > 0 && (
          <button
            className="tool-btn"
            title="Delete selection  ⌫"
            onClick={() => engineRef.current?.deleteSelection()}
          >
            <Trash2 size={14} strokeWidth={1.75} />
          </button>
        )}
        <div className="toolbar-sep" />
        <button
          className="tool-btn"
          title="Zoom to fit  ⇧1"
          onClick={() => engineRef.current?.zoomToFit()}
        >
          <Scan size={14} strokeWidth={1.75} />
        </button>
        <button
          className={`tool-btn${assetsOpen ? " active" : ""}`}
          title="Assets"
          onClick={() => setAssetsOpen((v) => !v)}
        >
          <LayoutGrid size={14} strokeWidth={1.75} />
        </button>
        <button
          className="tool-btn secondary"
          title="Export PNG"
          onClick={async () => {
            const bytes = await engineRef.current?.exportPng();
            if (!bytes) {
              useNoteStore.getState().pushToast("Draw something first", "warn");
              return;
            }
            const name = `${activePath ? titleOf(activePath) : "sketch"}.png`;
            const saved = await api.savePng(name, bytes);
            if (saved) useNoteStore.getState().pushToast(`Exported ${name}`);
          }}
        >
          <Download size={14} strokeWidth={1.75} />
        </button>
      </div>

      {showStyle && (
        <div className="canvas-style">
          <div className="style-row">
            <span className="style-label">Ink</span>
            {STROKE_SWATCHES.map((s) => (
              <button
                key={s.token}
                className={`swatch${style.stroke === s.token ? " active" : ""}`}
                style={{ background: color(s.token, theme) }}
                title={s.label}
                onClick={() => applyStyle({ stroke: s.token })}
              />
            ))}
          </div>
          {showWidth && (
            <div className="style-row">
              <span className="style-label">Weight</span>
              {WIDTHS.map((w) => (
                <button
                  key={w}
                  className={`width-btn${Math.abs(style.strokeWidth - w) < 0.05 ? " active" : ""}`}
                  onClick={() => applyStyle({ strokeWidth: w })}
                  title={`${w}px`}
                >
                  <span
                    className="width-dot"
                    style={{ width: 3 + w * 1.4, height: 3 + w * 1.4 }}
                  />
                </button>
              ))}
            </div>
          )}
          {showFill && (
            <div className="style-row">
              <span className="style-label">Fill</span>
              {FILL_SWATCHES.map((f) => (
                <button
                  key={f.token}
                  className={`fill-swatch${style.fill === f.token ? " active" : ""}`}
                  style={{
                    background:
                      f.token === "none"
                        ? `repeating-linear-gradient(45deg, transparent, transparent 3px, ${PALETTE[theme].grid} 3px, ${PALETTE[theme].grid} 4px)`
                        : f.token === "ink"
                          ? PALETTE[theme].inkFill
                          : PALETTE[theme].accentFill,
                  }}
                  title={f.label}
                  onClick={() => applyStyle({ fill: f.token })}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {assetsOpen && (
        <AssetPanel
          onPick={placeAsset}
          onClose={() => {
            setAssetsOpen(false);
            hostRef.current?.focus({ preventScroll: true });
          }}
        />
      )}

      <div className="canvas-zoom">
        <button
          className="icon-btn"
          style={{ width: 22, height: 22 }}
          onClick={() => engineRef.current?.setZoom(zoom / 1.25)}
          title="Zoom out"
        >
          <Minus size={11} />
        </button>
        <button
          className="zoom-value"
          onClick={() => engineRef.current?.setZoom(1)}
          title="Reset zoom"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          className="icon-btn"
          style={{ width: 22, height: 22 }}
          onClick={() => engineRef.current?.setZoom(zoom * 1.25)}
          title="Zoom in"
        >
          <Plus size={11} />
        </button>
      </div>

      {!showStyle && (
        <div className="canvas-hint">
          {tool === "select"
            ? "space drag · ⌘scroll zoom · double-click to type"
            : tool === "hand"
              ? "drag to pan · ⌘scroll zoom"
              : tool === "curveArrow"
                ? "drag an arc · move the middle handle to bend"
                : "shift constrains · alt draws from centre"}
        </div>
      )}

      {textEdit && (
        <div
          ref={textShellRef}
          className="text-editor-shell"
          style={{
            left: textEdit.left,
            top: textEdit.top,
            width: Math.max(textEdit.width, 140),
            fontSize: textEdit.fontSize,
            color: textEdit.color,
          }}
        >
          <textarea
            ref={textAreaRef}
            className="text-editor"
            value={textValue}
            spellCheck={false}
            placeholder="Type something"
            style={{
              minHeight: textEdit.fontSize * 1.4,
              lineHeight: 1.4,
            }}
            onChange={(e) => {
              setTextValue(e.target.value);
              textValueRef.current = e.target.value;
              const el = e.target;
              el.style.height = "auto";
              el.style.height = `${Math.max(el.scrollHeight, textEdit.fontSize * 1.4)}px`;
              const width = Math.max(textEdit.width, 140, Math.min(620, el.scrollWidth + 12));
              el.style.width = `${width}px`;
              if (textShellRef.current) textShellRef.current.style.width = `${width + 4}px`;
            }}
            onBlur={() => commitText(false)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                e.preventDefault();
                // Excalidraw behavior: Escape commits typed text, or discards if empty
                commitText(!textValueRef.current.trim());
              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                commitText(false);
              }
            }}
            onPointerDown={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

function AssetPanel({
  onPick,
  onClose,
}: {
  onPick: (asset: AssetDef) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<AssetCategory | "all">("all");
  const items = useMemo(() => searchAssets(query, category), [query, category]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <aside
      className="asset-panel"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="asset-head">
        <span>Assets</span>
        <span className="asset-count">{items.length}</span>
        <button className="icon-btn" onClick={onClose} title="Close assets">
          <X size={13} />
        </button>
      </div>
      <input
        ref={inputRef}
        className="asset-search-input"
        placeholder="Search Spark, Kafka, queues…"
        value={query}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="asset-cats">
        {ASSET_CATEGORIES.map((c) => (
          <button
            key={c.id}
            className={`asset-cat${category === c.id ? " active" : ""}`}
            onClick={() => setCategory(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="asset-grid">
        {items.map((asset) => (
          <button
            key={asset.id}
            className="asset-tile"
            title={asset.name}
            onClick={() => onPick(asset)}
          >
            <span className="asset-glyph">
              <AssetGlyph asset={asset} size={21} strokeWidth={1.6} />
            </span>
            <span className="asset-name">{asset.name}</span>
          </button>
        ))}
        {items.length === 0 && (
          <div className="asset-empty">No assets match “{query}”.</div>
        )}
      </div>
      <div className="asset-foot">Click an icon to place it on the board</div>
    </aside>
  );
}
