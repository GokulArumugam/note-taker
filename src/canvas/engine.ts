import { getStroke } from "perfect-freehand";
import type {
  Camera,
  DrawElement,
  DrawingDoc,
  ElementStyle,
  ElementType,
  Point,
  Tool,
} from "../lib/types";
import {
  clamp,
  elementBounds,
  hitElement,
  quadPoint,
  measuredTextSize,
  MAX_ZOOM,
  MIN_ZOOM,
  normalizeBounds,
  pointsBounds,
  rectsIntersect,
  scaleElement,
  screenToWorld,
  snapAngle,
  translateElement,
  uid,
  unionBounds,
  visibleWorld,
  worldToScreen,
  type Bounds,
} from "./geometry";
import { color, fillColor, PALETTE } from "./palette";
import { getAssetImage } from "../assets/assets";
import type { Theme } from "../lib/types";

export interface TextEditRequest {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  color: string;
  text: string;
  isNew: boolean;
}

export interface EngineCallbacks {
  onChange: (path: string, doc: DrawingDoc) => void;
  onSelection: (
    count: number,
    canResize: boolean,
    style: ElementStyle | null,
    type: ElementType | null,
  ) => void;
  onHistory: (h: { canUndo: boolean; canRedo: boolean }) => void;
  onTextEdit: (req: TextEditRequest | null) => void;
  onZoom: (zoom: number) => void;
  onToolChange: (tool: Tool) => void;
}

interface EngineOptions {
  theme: Theme;
  style: ElementStyle;
  tool: Tool;
  callbacks: EngineCallbacks;
}

type Handle = "nw" | "ne" | "sw" | "se";

type Action =
  | {
      kind: "pan";
      sx: number;
      sy: number;
      camX: number;
      camY: number;
      lastX: number;
      lastY: number;
      lastT: number;
      moved: boolean;
    }
  | {
      kind: "move";
      startX: number;
      startY: number;
      orig: Map<string, DrawElement>;
      moved: boolean;
    }
  | {
      kind: "resize";
      handle: Handle;
      anchor: { x: number; y: number };
      start: Bounds;
      orig: Map<string, DrawElement>;
      moved: boolean;
    }
  | {
      kind: "endpoint";
      id: string;
      index: number;
      moved: boolean;
    }
  | {
      kind: "marquee";
      startX: number;
      startY: number;
      x: number;
      y: number;
      w: number;
      h: number;
      additive: boolean;
      base: string[];
    }
  | {
      kind: "create";
      type: ElementType;
      startX: number;
      startY: number;
      x: number;
      y: number;
      w: number;
      h: number;
      points: Point[];
      curve?: Point;
      moved: boolean;
    }
  | { kind: "erase" };

const MIN_DRAW_DISTANCE = 1.1;

export class CanvasEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private theme: Theme;
  private style: ElementStyle;
  private tool: Tool;
  private cb: EngineCallbacks;

  elements: DrawElement[] = [];
  camera: Camera = { x: 40, y: 40, zoom: 1 };
  selection = new Set<string>();
  private docPath: string | null = null;

  private width = 1;
  private height = 1;
  private dpr = 1;
  private dirty = true;
  private raf = 0;
  private lastFrame = 0;
  /** True while consecutive frames are being produced. */
  private animating = false;

  private spaceHeld = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private action: Action | null = null;
  private hoverX = 0;
  private hoverY = 0;

  private zoomTarget: { zoom: number; sx: number; sy: number; wx: number; wy: number } | null = null;
  private panVel = { x: 0, y: 0 };

  private editingId: string | null = null;
  private editingNew = false;

  private history: string[] = ["[]"];
  private hIndex = 0;

  private pathCache = new Map<string, { version: number; path: Path2D }>();
  private persistTimer: number | undefined;
  private touched = false;
  private destroyed = false;
  private resizeObserver: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, opts: EngineOptions) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.theme = opts.theme;
    this.style = { ...opts.style };
    this.tool = opts.tool;
    this.cb = opts.callbacks;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();
    this.bind();

    this.invalidate();
    this.emitHistory();
  }

  /* ------------------------------ lifecycle ------------------------------ */

  private bind() {
    const c = this.canvas;
    c.addEventListener("pointerdown", this.onPointerDown);
    c.addEventListener("pointermove", this.onPointerMove);
    c.addEventListener("pointerup", this.onPointerUp);
    c.addEventListener("pointercancel", this.onPointerUp);
    c.addEventListener("dblclick", this.onDoubleClick);
    c.addEventListener("wheel", this.onWheel, { passive: false });
    c.addEventListener("contextmenu", this.onContextMenu);
    window.addEventListener("resize", this.resize);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.persistTimer);
    this.resizeObserver.disconnect();
    const c = this.canvas;
    c.removeEventListener("pointerdown", this.onPointerDown);
    c.removeEventListener("pointermove", this.onPointerMove);
    c.removeEventListener("pointerup", this.onPointerUp);
    c.removeEventListener("pointercancel", this.onPointerUp);
    c.removeEventListener("dblclick", this.onDoubleClick);
    c.removeEventListener("wheel", this.onWheel);
    c.removeEventListener("contextmenu", this.onContextMenu);
    window.removeEventListener("resize", this.resize);
  }

  resize = () => {
    const parent = this.canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.invalidate();
  };

  setTheme(theme: Theme) {
    if (theme === this.theme) return;
    this.theme = theme;
    this.invalidate();
  }

  setTool(tool: Tool) {
    this.tool = tool;
    this.updateCursor();
  }

  private internalSetTool(tool: Tool) {
    this.tool = tool;
    this.cb.onToolChange(tool);
    this.updateCursor();
  }

  adoptStyle(style: ElementStyle) {
    this.style = { ...style };
  }

  setStyle(style: ElementStyle) {
    this.style = { ...style };
    if (this.selection.size) {
      for (const el of this.elements) {
        if (!this.selection.has(el.id)) continue;
        el.style = { ...el.style, ...style };
        el.version++;
      }
      this.rebuildCache();
      this.pushHistory();
      this.persistNow();
      this.emitSelection();
      this.invalidate();
    }
  }

  setSpaceHeld(held: boolean) {
    this.spaceHeld = held;
    this.updateCursor();
  }

  setDoc(path: string | null, doc: DrawingDoc | null) {
    window.clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    this.finishTextEdit();
    this.docPath = path;
    const cloned = doc?.elements ? structuredClone(doc.elements) : [];
    this.elements = cloned.map((el) => normalizeBounds(el));
    if (doc?.camera) this.camera = { ...doc.camera };
    else this.camera = { x: 48, y: 48, zoom: 1 };
    this.selection.clear();
    this.editingId = null;
    this.action = null;
    this.history = [JSON.stringify(this.elements)];
    this.hIndex = 0;
    this.zoomTarget = null;
    this.panVel = { x: 0, y: 0 };
    this.touched = false;
    this.pathCache.clear();
    this.emitSelection();
    this.emitHistory();
    this.invalidate();
    this.cb.onZoom(this.camera.zoom);
  }

  getDoc(): DrawingDoc {
    return {
      version: 1,
      elements: structuredClone(this.elements),
      camera: { ...this.camera },
    };
  }

  /* ------------------------------ animation loop ------------------------------ */

  private loop = (now: number) => {
    this.raf = 0;
    if (this.destroyed) return;
    // The first frame after idling has no meaningful delta.
    const dt = this.animating ? Math.min(48, now - this.lastFrame) : 16;
    this.lastFrame = now;
    if (this.animate(dt)) this.dirty = true;
    if (this.dirty) {
      this.draw();
      this.dirty = false;
    }
    this.animating = !!(this.zoomTarget || this.panVel.x || this.panVel.y);
    if (this.animating) this.requestFrame();
  };

  /** Frames run only on demand, so an idle board uses no CPU. */
  private requestFrame() {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
  }

  private animate(dtMs: number): boolean {
    let changed = false;
    const dt = dtMs / 1000;

    if (this.zoomTarget) {
      const { zoom, sx, sy, wx, wy } = this.zoomTarget;
      const t = 1 - Math.exp(-dt * 18);
      const next = this.camera.zoom + (zoom - this.camera.zoom) * t;
      const settled = Math.abs(next - zoom) < 0.0004;
      this.camera.zoom = settled ? zoom : next;
      this.camera.x = sx - wx * this.camera.zoom;
      this.camera.y = sy - wy * this.camera.zoom;
      if (settled) this.zoomTarget = null;
      changed = true;
    }

    if (Math.abs(this.panVel.x) > 4 || Math.abs(this.panVel.y) > 4) {
      this.camera.x += this.panVel.x * dt;
      this.camera.y += this.panVel.y * dt;
      const decay = Math.exp(-dt * 6.5);
      this.panVel.x *= decay;
      this.panVel.y *= decay;
      changed = true;
    } else if (this.panVel.x || this.panVel.y) {
      this.panVel = { x: 0, y: 0 };
    }

    if (changed) {
      this.cb.onZoom(this.camera.zoom);
      this.schedulePersist(900);
    }
    return changed;
  }

  private invalidate() {
    this.dirty = true;
    this.requestFrame();
  }

  /* ------------------------------ drawing ------------------------------ */

  private draw() {
    const { ctx, width, height, dpr } = this;
    const pal = PALETTE[this.theme];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = pal.paper;
    ctx.fillRect(0, 0, width, height);
    this.drawGrid(pal);

    const cam = this.camera;
    ctx.setTransform(dpr * cam.zoom, 0, 0, dpr * cam.zoom, dpr * cam.x, dpr * cam.y);
    const view = visibleWorld(cam, width, height);
    const margin = 60 / cam.zoom;
    const cull: Bounds = {
      x: view.x - margin,
      y: view.y - margin,
      w: view.w + margin * 2,
      h: view.h + margin * 2,
    };

    for (const el of this.elements) {
      if (el.id === this.editingId) continue;
      const b = elementBounds(el);
      if (!rectsIntersect(b, cull)) continue;
      this.drawElement(ctx, el);
    }

    if (this.action?.kind === "create") {
      const draft = this.draftElement();
      if (draft) this.drawElement(ctx, draft);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.action?.kind === "marquee") {
      const a = this.action;
      const x = Math.min(a.startX, a.x);
      const y = Math.min(a.startY, a.y);
      const w = Math.abs(a.x - a.startX);
      const h = Math.abs(a.y - a.startY);
      ctx.fillStyle = pal.selectionSoft;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = pal.selection;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.setLineDash([]);
    }

    this.drawSelection(pal);
  }

  private drawGrid(pal: (typeof PALETTE)[Theme]) {
    const { ctx, width, height, camera } = this;
    let step = 24 * camera.zoom;
    if (step < 13) step *= Math.pow(2, Math.ceil(Math.log2(13 / step)));
    if (step > 46) step /= Math.pow(2, Math.ceil(Math.log2(step / 46)));
    const ox = ((camera.x % step) + step) % step;
    const oy = ((camera.y % step) + step) % step;
    ctx.fillStyle = pal.grid;
    const r = Math.max(0.85, Math.min(1.4, camera.zoom));
    ctx.beginPath();
    let count = 0;
    for (let x = ox; x < width; x += step) {
      for (let y = oy; y < height; y += step) {
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
        if (++count > 9000) break;
      }
      if (count > 9000) break;
    }
    ctx.fill();
  }

  private strokePath(el: DrawElement): Path2D {
    const cached = this.pathCache.get(el.id);
    if (cached && cached.version === el.version) return cached.path;
    const pts = (el.points ?? []).map(([x, y, p]) => ({ x, y, pressure: p }));
    const outline = getStroke(pts, {
      size: el.style.strokeWidth * 2.4 + 0.4,
      thinning: 0.55,
      smoothing: 0.56,
      streamline: 0.42,
      simulatePressure: false,
      last: true,
      start: { taper: 0, cap: true },
      end: { taper: 0, cap: true },
    });
    const path = new Path2D();
    if (outline.length > 0) {
      path.moveTo(outline[0][0], outline[0][1]);
      for (let i = 1; i < outline.length; i++) {
        path.lineTo(outline[i][0], outline[i][1]);
      }
      path.closePath();
    }
    this.pathCache.set(el.id, { version: el.version, path });
    return path;
  }

  private drawElement(ctx: CanvasRenderingContext2D, el: DrawElement) {
    const stroke = color(el.style.stroke, this.theme);
    const fill = fillColor(el.style.fill, this.theme);
    const b = elementBounds(el);
    ctx.save();
    ctx.globalAlpha = el.style.opacity ?? 1;

    if (el.type === "draw") {
      const path = this.strokePath(el);
      ctx.fillStyle = stroke;
      if (el.style.opacity < 0.9) {
        ctx.globalCompositeOperation = this.theme === "dark" ? "screen" : "multiply";
      }
      ctx.fill(path);
    } else if (el.type === "rect") {
      const r = Math.min(9, Math.abs(el.w) / 4, Math.abs(el.h) / 4);
      this.roundRect(ctx, b.x, b.y, b.w, b.h, r);
      if (fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(el.style.strokeWidth, 1 / this.camera.zoom);
      ctx.lineJoin = "round";
      ctx.stroke();
    } else if (el.type === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(
        b.x + b.w / 2,
        b.y + b.h / 2,
        Math.max(0.5, b.w / 2),
        Math.max(0.5, b.h / 2),
        0,
        0,
        Math.PI * 2,
      );
      if (fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(el.style.strokeWidth, 1 / this.camera.zoom);
      ctx.stroke();
    } else if (el.type === "diamond") {
      ctx.beginPath();
      ctx.moveTo(b.x + b.w / 2, b.y);
      ctx.lineTo(b.x + b.w, b.y + b.h / 2);
      ctx.lineTo(b.x + b.w / 2, b.y + b.h);
      ctx.lineTo(b.x, b.y + b.h / 2);
      ctx.closePath();
      if (fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(el.style.strokeWidth, 1 / this.camera.zoom);
      ctx.lineJoin = "round";
      ctx.stroke();
    } else if (el.type === "line" || el.type === "arrow") {
      this.drawArrow(ctx, el, Math.max(el.style.strokeWidth, 1 / this.camera.zoom));
    } else if (el.type === "text") {
      const fontSize = el.fontSize ?? 22;
      ctx.fillStyle = stroke;
      ctx.font = `500 ${fontSize}px "JetBrains Mono", monospace`;
      ctx.textBaseline = "top";
      const lines = (el.text ?? "").split("\n");
      const lh = fontSize * 1.4;
      lines.forEach((line, i) => {
        ctx.fillText(line, b.x + 2, b.y + 2 + i * lh);
      });
    } else if (el.type === "icon") {
      if (el.assetId) {
        const img = getAssetImage(el.assetId, stroke, () => this.invalidate());
        if (img) {
          ctx.drawImage(img, b.x, b.y, Math.max(1, b.w), Math.max(1, b.h));
        } else {
          ctx.globalAlpha *= 0.25;
          ctx.setLineDash([5 / this.camera.zoom, 4 / this.camera.zoom]);
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1 / this.camera.zoom;
          ctx.strokeRect(b.x, b.y, b.w, b.h);
          ctx.setLineDash([]);
        }
      }
    }
    ctx.restore();
  }

  private drawArrow(
    ctx: CanvasRenderingContext2D,
    el: DrawElement,
    lineWidth: number,
  ) {
    const pts = el.points ?? [];
    if (pts.length < 2) return;
    const [x1, y1] = pts[0];
    const [x2, y2] = pts[1];
    const stroke = color(el.style.stroke, this.theme);
    const curve = el.curve;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    if (curve) {
      ctx.quadraticCurveTo(curve[0], curve[1], x2, y2);
    } else {
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    if (el.type === "arrow") {
      const angle = curve
        ? Math.atan2(y2 - curve[1], x2 - curve[0])
        : Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(11, lineWidth * 3.4);
      const spread = 0.42;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle - spread), y2 - head * Math.sin(angle - spread));
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle + spread), y2 - head * Math.sin(angle + spread));
      ctx.stroke();
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ) {
    ctx.beginPath();
    const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  private selectionBounds(): Bounds | null {
    const list: Bounds[] = [];
    for (const el of this.elements) {
      if (this.selection.has(el.id)) list.push(elementBounds(el));
    }
    return unionBounds(list);
  }

  private handlePoints(b: Bounds): { handle: Handle; x: number; y: number }[] {
    return [
      { handle: "nw", x: b.x, y: b.y },
      { handle: "ne", x: b.x + b.w, y: b.y },
      { handle: "sw", x: b.x, y: b.y + b.h },
      { handle: "se", x: b.x + b.w, y: b.y + b.h },
    ];
  }

  private drawSelection(pal: (typeof PALETTE)[Theme]) {
    if (this.editingId || !this.selection.size) return;
    const b = this.selectionBounds();
    if (!b) return;
    const cam = this.camera;
    const ctx = this.ctx;
    const p1 = worldToScreen(cam, b.x, b.y);
    const p2 = worldToScreen(cam, b.x + b.w, b.y + b.h);
    const w = Math.max(1, p2.x - p1.x);
    const h = Math.max(1, p2.y - p1.y);
    ctx.save();
    ctx.strokeStyle = pal.selection;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(Math.round(p1.x) + 0.5, Math.round(p1.y) + 0.5, Math.round(w), Math.round(h));
    ctx.setLineDash([]);

    const single = this.selection.size === 1 ? this.elements.find((e) => this.selection.has(e.id)) : null;
    if (single && (single.type === "line" || single.type === "arrow") && single.points?.length) {
      const arrowPts: { x: number; y: number; control?: boolean }[] = [
        { x: single.points[0][0], y: single.points[0][1] },
        { x: single.points[1][0], y: single.points[1][1] },
      ];
      if (single.curve) arrowPts.push({ x: single.curve[0], y: single.curve[1], control: true });
      if (single.curve) {
        ctx.save();
        ctx.strokeStyle = pal.selection;
        ctx.globalAlpha = 0.45;
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1;
        for (const pt of arrowPts.slice(0, 2)) {
          const a = worldToScreen(cam, pt.x, pt.y);
          const c = worldToScreen(cam, single.curve[0], single.curve[1]);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
          ctx.stroke();
        }
        ctx.restore();
      }
      for (const pt of arrowPts) {
        const s = worldToScreen(cam, pt.x, pt.y);
        ctx.beginPath();
        ctx.arc(s.x, s.y, pt.control ? 4.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = pal.paper;
        ctx.fill();
        ctx.strokeStyle = pal.selection;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (pt.control) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, 1.6, 0, Math.PI * 2);
          ctx.fillStyle = pal.selection;
          ctx.fill();
        }
      }
    } else if (!single || single.type !== "text") {
      for (const hp of this.handlePoints(b)) {
        const s = worldToScreen(cam, hp.x, hp.y);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.paper;
        ctx.fill();
        ctx.strokeStyle = pal.selection;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /* ------------------------------ interactions ------------------------------ */

  private local(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private world(e: { clientX: number; clientY: number }) {
    const p = this.local(e as PointerEvent);
    return screenToWorld(this.camera, p.x, p.y);
  }

  private onContextMenu = (e: Event) => {
    e.preventDefault();
  };

  private onPointerDown = (e: PointerEvent) => {
    this.focusCanvas();
    if (e.button === 2) return;
    if (this.editingId) return;
    if (this.tool === "text") {
      // Keep the browser from moving focus back to the canvas host after the
      // textarea mounts during this same gesture.
      e.preventDefault();
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events have no real pointer to capture */
    }
    const p = this.local(e);
    const w = screenToWorld(this.camera, p.x, p.y);
    this.zoomTarget = null;

    if (e.button === 1 || this.spaceHeld || this.tool === "hand") {
      this.action = {
        kind: "pan",
        sx: p.x,
        sy: p.y,
        camX: this.camera.x,
        camY: this.camera.y,
        lastX: p.x,
        lastY: p.y,
        lastT: performance.now(),
        moved: false,
      };
      this.panVel = { x: 0, y: 0 };
      this.updateCursor();
      return;
    }

    if (this.tool === "select") {
      if (this.selection.size) {
        const b = this.selectionBounds();
        if (b) {
          const single =
            this.selection.size === 1
              ? this.elements.find((el) => this.selection.has(el.id))
              : null;
          if (single && (single.type === "line" || single.type === "arrow") && single.points) {
            const candidates: { idx: number; x: number; y: number }[] = [
              { idx: 0, x: single.points[0][0], y: single.points[0][1] },
              { idx: 1, x: single.points[1][0], y: single.points[1][1] },
            ];
            if (single.curve) {
              candidates.push({ idx: 2, x: single.curve[0], y: single.curve[1] });
            }
            for (const cand of candidates) {
              const s = worldToScreen(this.camera, cand.x, cand.y);
              if (Math.hypot(s.x - p.x, s.y - p.y) < 10) {
                this.action = { kind: "endpoint", id: single.id, index: cand.idx, moved: false };
                this.pushHistory();
                return;
              }
            }
          } else if (single?.type !== "text") {
            for (const hp of this.handlePoints(b)) {
              const s = worldToScreen(this.camera, hp.x, hp.y);
              if (Math.hypot(s.x - p.x, s.y - p.y) < 10) {
                const anchor =
                  hp.handle === "nw"
                    ? { x: b.x + b.w, y: b.y + b.h }
                    : hp.handle === "ne"
                      ? { x: b.x, y: b.y + b.h }
                      : hp.handle === "sw"
                        ? { x: b.x + b.w, y: b.y }
                        : { x: b.x, y: b.y };
                this.action = {
                  kind: "resize",
                  handle: hp.handle,
                  anchor,
                  start: { ...b },
                  orig: this.snapshotSelection(),
                  moved: false,
                };
                this.pushHistory();
                return;
              }
            }
          }
        }
      }

      const hit = this.pick(w.x, w.y);
      if (hit) {
        if (e.shiftKey) {
          if (this.selection.has(hit.id)) this.selection.delete(hit.id);
          else this.selection.add(hit.id);
        } else if (!this.selection.has(hit.id)) {
          this.selection = new Set([hit.id]);
        }
        this.emitSelection();
        this.action = {
          kind: "move",
          startX: w.x,
          startY: w.y,
          orig: this.snapshotSelection(),
          moved: false,
        };
        this.updateCursor();
      } else {
        if (!e.shiftKey) {
          this.selection.clear();
          this.emitSelection();
        }
        this.action = {
          kind: "marquee",
          startX: p.x,
          startY: p.y,
          x: p.x,
          y: p.y,
          w: 0,
          h: 0,
          additive: e.shiftKey,
          base: Array.from(this.selection),
        };
      }
      this.invalidate();
      return;
    }

    if (this.tool === "eraser") {
      this.eraseAt(w.x, w.y);
      this.action = { kind: "erase" };
      this.invalidate();
      return;
    }

    if (this.tool === "text") {
      this.createTextAt(w.x, w.y);
      return;
    }

    const type: ElementType =
      this.tool === "curveArrow"
        ? "arrow"
        : this.tool === "draw"
          ? "draw"
          : this.tool === "highlighter"
            ? "draw"
            : this.tool;
    const start: Action = {
      kind: "create",
      type,
      startX: w.x,
      startY: w.y,
      x: w.x,
      y: w.y,
      w: 0,
      h: 0,
      points: [[w.x, w.y, 0.65]],
      moved: false,
    };
    this.action = start;
    this.invalidate();
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.pointers.has(e.pointerId))
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = this.local(e);
    this.hoverX = p.x;
    this.hoverY = p.y;
    const w = screenToWorld(this.camera, p.x, p.y);
    const a = this.action;

    if (!a) {
      this.updateCursor();
      return;
    }

    if (a.kind === "pan") {
      const now = performance.now();
      const dt = Math.max(1, now - a.lastT);
      const dx = p.x - a.sx;
      const dy = p.y - a.sy;
      this.camera.x = a.camX + dx;
      this.camera.y = a.camY + dy;
      this.panVel = { x: ((p.x - a.lastX) / dt) * 1000, y: ((p.y - a.lastY) / dt) * 1000 };
      a.lastX = p.x;
      a.lastY = p.y;
      a.lastT = now;
      if (Math.abs(dx) + Math.abs(dy) > 3) a.moved = true;
      this.schedulePersist(900);
      this.invalidate();
      return;
    }

    if (a.kind === "move") {
      let dx = w.x - a.startX;
      let dy = w.y - a.startY;
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      if (Math.abs(dx) + Math.abs(dy) > 0.02) a.moved = true;
      for (const el of this.elements) {
        const orig = a.orig.get(el.id);
        if (!orig) continue;
        const next = translateElement(orig, dx, dy);
        el.x = next.x;
        el.y = next.y;
        if (next.points) el.points = next.points;
        el.version++;
      }
      this.invalidate();
      return;
    }

    if (a.kind === "resize") {
      const bw = Math.max(1e-3, a.start.w);
      const bh = Math.max(1e-3, a.start.h);
      let rawSx =
        a.handle === "nw" || a.handle === "sw"
          ? (a.anchor.x - w.x) / bw
          : (w.x - a.anchor.x) / bw;
      let rawSy =
        a.handle === "nw" || a.handle === "ne"
          ? (a.anchor.y - w.y) / bh
          : (w.y - a.anchor.y) / bh;
      rawSx = clamp(rawSx, 0.02, 60);
      rawSy = clamp(rawSy, 0.02, 60);
      if (e.shiftKey) {
        const s = Math.max(rawSx, rawSy);
        rawSx = s;
        rawSy = s;
      }
      a.moved = true;
      for (const el of this.elements) {
        const orig = a.orig.get(el.id);
        if (!orig) continue;
        const next = scaleElement(orig, a.anchor.x, a.anchor.y, rawSx, rawSy);
        el.x = next.x;
        el.y = next.y;
        el.w = next.w;
        el.h = next.h;
        if (next.points) el.points = next.points;
        el.version++;
      }
      this.invalidate();
      return;
    }

    if (a.kind === "endpoint") {
      const el = this.elements.find((x) => x.id === a.id);
      if (!el?.points) return;
      if (a.index === 2) {
        el.curve = [w.x, w.y, 0.65];
      } else {
        const other = el.points[a.index === 0 ? 1 : 0];
        let target = { x: w.x, y: w.y };
        if (e.shiftKey && other) target = snapAngle(other[0], other[1], w.x, w.y);
        el.points[a.index] = [target.x, target.y, 0.65];
      }
      el.version++;
      const norm = normalizeBounds(el);
      el.x = norm.x;
      el.y = norm.y;
      el.w = norm.w;
      el.h = norm.h;
      a.moved = true;
      this.invalidate();
      return;
    }

    if (a.kind === "marquee") {
      a.x = p.x;
      a.y = p.y;
      a.w = p.x - a.startX;
      a.h = p.y - a.startY;
      const rect = {
        x: Math.min(a.startX, a.x),
        y: Math.min(a.startY, a.y),
        w: Math.abs(a.w),
        h: Math.abs(a.h),
      };
      const start = screenToWorld(this.camera, rect.x, rect.y);
      const end = screenToWorld(this.camera, rect.x + rect.w, rect.y + rect.h);
      const worldRect = { x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
      const picked = this.elements
        .filter((el) => rectsIntersect(elementBounds(el), worldRect))
        .map((el) => el.id);
      this.selection = new Set(a.additive ? [...a.base, ...picked] : picked);
      this.emitSelection();
      this.invalidate();
      return;
    }

    if (a.kind === "create") {
      if (a.type === "draw") {
        const last = a.points[a.points.length - 1];
        const dx = w.x - last[0];
        const dy = w.y - last[1];
        const dist = Math.hypot(dx, dy);
        if (dist * this.camera.zoom > MIN_DRAW_DISTANCE) {
          const speed = p.x !== undefined ? Math.hypot(e.movementX, e.movementY) : 0;
          const pressure = clamp(1 - speed / 46, 0.3, 1);
          a.points.push([w.x, w.y, pressure]);
        }
        a.x = a.startX;
        a.y = a.startY;
        const b = pointsBounds(a.points);
        a.x = b.x;
        a.y = b.y;
        a.w = b.w;
        a.h = b.h;
        a.moved = a.points.length > 2;
      } else if (a.type === "line" || a.type === "arrow") {
        let end = { x: w.x, y: w.y };
        if (e.shiftKey) end = snapAngle(a.startX, a.startY, w.x, w.y);
        a.points = [
          [a.startX, a.startY, 0.65],
          [end.x, end.y, 0.65],
        ];
        if (this.tool === "curveArrow") {
          const dx = end.x - a.startX;
          const dy = end.y - a.startY;
          const len = Math.max(1, Math.hypot(dx, dy));
          const nx = -dy / len;
          const ny = dx / len;
          const bulge = Math.min(160, len * 0.22);
          a.curve = [
            (a.startX + end.x) / 2 + nx * bulge,
            (a.startY + end.y) / 2 + ny * bulge,
            0.65,
          ];
        } else {
          a.curve = undefined;
        }
        const b = pointsBounds(a.points);
        a.x = b.x;
        a.y = b.y;
        a.w = b.w;
        a.h = b.h;
        a.moved = Math.hypot(end.x - a.startX, end.y - a.startY) > 0.5;
      } else {
        let x = Math.min(a.startX, w.x);
        let y = Math.min(a.startY, w.y);
        let width = Math.abs(w.x - a.startX);
        let height = Math.abs(w.y - a.startY);
        if (e.shiftKey) {
          const s = Math.max(width, height);
          width = s;
          height = s;
          x = w.x < a.startX ? a.startX - s : a.startX;
          y = w.y < a.startY ? a.startY - s : a.startY;
        }
        if (e.altKey) {
          x = a.startX - width;
          y = a.startY - height;
          width *= 2;
          height *= 2;
        }
        a.x = x;
        a.y = y;
        a.w = width;
        a.h = height;
        a.moved = width + height > 1;
      }
      this.invalidate();
      return;
    }

    if (a.kind === "erase") {
      this.eraseAt(w.x, w.y);
      this.invalidate();
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    const a = this.action;
    this.action = null;

    if (!a) return;

    if (a.kind === "pan") {
      if (!a.moved) this.panVel = { x: 0, y: 0 };
      this.schedulePersist(400);
      this.updateCursor();
      return;
    }

    if (a.kind === "create") {
      const type = a.type;
      const valid =
        type === "draw"
          ? a.points.length > 1 && a.moved
          : Math.abs(a.w) > 1 || Math.abs(a.h) > 1 || a.moved;
      if (valid) {
        const isHighlighter = this.tool === "highlighter";
        const style: ElementStyle = isHighlighter
          ? { ...this.style, strokeWidth: Math.max(12, this.style.strokeWidth * 5), opacity: 0.32 }
          : { ...this.style };
        const el: DrawElement = normalizeBounds({
          id: uid(),
          type,
          x: a.x,
          y: a.y,
          w: a.w,
          h: a.h,
          points: type === "draw" || type === "line" || type === "arrow" ? a.points : undefined,
          curve: type === "arrow" ? a.curve : undefined,
          style,
          seed: Math.floor(Math.random() * 1000),
          version: 1,
        });
        this.elements.push(el);
        this.selection = new Set([el.id]);
        this.emitSelection();
        this.pushHistory();
        this.persistNow();
        if (type !== "draw") this.internalSetTool("select");
      }
      this.updateCursor();
      this.invalidate();
      return;
    }

    if (a.kind === "move" || a.kind === "resize" || a.kind === "endpoint") {
      if (a.moved) {
        this.pushHistory();
        this.persistNow();
      }
      this.updateCursor();
      return;
    }

    if (a.kind === "marquee") {
      if (Math.abs(a.w) < 2 && Math.abs(a.h) < 2) {
        if (!a.additive) {
          this.selection.clear();
          this.emitSelection();
        }
      }
      this.invalidate();
      return;
    }

    if (a.kind === "erase") {
      this.pushHistory();
      this.persistNow();
    }
  };

  private onDoubleClick = (e: MouseEvent) => {
    const w = this.world(e);
    const hit = this.pick(w.x, w.y);
    if (hit?.type === "text") {
      this.beginTextEdit(hit.id, false);
      return;
    }
    if (this.tool === "select") {
      this.createTextAt(w.x, w.y);
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.editingId) return;
    const p = this.local(e);
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.0024);
      const base = this.zoomTarget?.zoom ?? this.camera.zoom;
      const z = clamp(base * factor, MIN_ZOOM, MAX_ZOOM);
      const wx = (p.x - this.camera.x) / this.camera.zoom;
      const wy = (p.y - this.camera.y) / this.camera.zoom;
      this.zoomTarget = { zoom: z, sx: p.x, sy: p.y, wx, wy };
      this.panVel = { x: 0, y: 0 };
      this.requestFrame();
    } else {
      this.camera.x -= e.deltaX;
      this.camera.y -= e.deltaY;
      this.panVel = { x: -e.deltaX * 34, y: -e.deltaY * 34 };
      this.panVel.x = clamp(this.panVel.x, -3600, 3600);
      this.panVel.y = clamp(this.panVel.y, -3600, 3600);
      this.schedulePersist(1000);
      this.invalidate();
    }
  };

  /* ------------------------------ text editing ------------------------------ */

  createTextAt(x: number, y: number) {
    const fontSize = 20;
    const el: DrawElement = {
      id: uid(),
      type: "text",
      x,
      y,
      w: 200,
      h: fontSize * 1.4,
      text: "",
      fontSize,
      style: { ...this.style, stroke: this.style.stroke || "ink", fill: "none", opacity: 1 },
      seed: Math.floor(Math.random() * 1000),
      version: 1,
    };
    this.elements.push(el);
    this.selection = new Set([el.id]);
    this.emitSelection();
    this.beginTextEdit(el.id, true);
  }

  beginTextEdit(id: string, isNew: boolean) {
    const el = this.elements.find((x) => x.id === id);
    if (!el || el.type !== "text") return;
    this.editingId = id;
    this.editingNew = isNew;
    const cam = this.camera;
    const s = worldToScreen(cam, el.x, el.y);
    const fontSize = (el.fontSize ?? 20) * cam.zoom;
    this.cb.onTextEdit({
      id,
      left: s.x,
      top: s.y,
      width: Math.max(120, el.w * cam.zoom),
      height: Math.max(fontSize * 1.4, el.h * cam.zoom),
      fontSize: Math.max(11, fontSize),
      color: color(el.style.stroke, this.theme),
      text: el.text ?? "",
      isNew,
    });
    this.invalidate();
  }

  commitText(id: string, text: string) {
    const el = this.elements.find((x) => x.id === id);
    if (!el) return;
    const trimmed = text.replace(/\s+$/, "");
    if (!trimmed) {
      this.elements = this.elements.filter((x) => x.id !== id);
      this.selection.delete(id);
      this.editingId = null;
      this.editingNew = false;
      this.cb.onTextEdit(null);
      this.emitSelection();
      this.invalidate();
      return;
    }
    el.text = trimmed;
    const size = measuredTextSize(trimmed, el.fontSize ?? 22, this.ctx);
    el.w = size.w + 8;
    el.h = size.h;
    el.version++;
    this.editingId = null;
    this.editingNew = false;
    this.cb.onTextEdit(null);
    this.selection = new Set([id]);
    this.pushHistory();
    this.persistNow();
    this.emitSelection();
    if (this.tool === "text") this.internalSetTool("select");
    this.invalidate();
  }

  cancelText() {
    if (!this.editingId) return;
    const id = this.editingId;
    if (this.editingNew) {
      this.elements = this.elements.filter((x) => x.id !== id);
      this.selection.delete(id);
      this.emitSelection();
    }
    this.editingId = null;
    this.editingNew = false;
    this.cb.onTextEdit(null);
    this.invalidate();
  }

  finishTextEdit() {
    if (!this.editingId) return;
    this.cb.onTextEdit(null);
    if (this.editingNew) {
      const el = this.elements.find((x) => x.id === this.editingId);
      if (el && !el.text?.trim()) {
        this.elements = this.elements.filter((x) => x.id !== this.editingId);
        this.selection.delete(this.editingId);
        this.emitSelection();
      }
    }
    this.editingId = null;
    this.editingNew = false;
    this.invalidate();
  }

  /* ------------------------------ helpers ------------------------------ */

  private draftElement(): DrawElement | null {
    const a = this.action;
    if (!a || a.kind !== "create") return null;
    const isHighlighter = this.tool === "highlighter";
    return {
      id: "draft",
      type: a.type,
      x: a.x,
      y: a.y,
      w: a.w,
      h: a.h,
      points: a.type === "draw" || a.type === "line" || a.type === "arrow" ? a.points : undefined,
      curve: a.type === "arrow" ? a.curve : undefined,
      style: isHighlighter
        ? { ...this.style, strokeWidth: Math.max(12, this.style.strokeWidth * 5), opacity: 0.32 }
        : this.style,
      seed: 1,
      version: 1,
    };
  }

  private pick(x: number, y: number): DrawElement | null {
    for (let i = this.elements.length - 1; i >= 0; i--) {
      const el = this.elements[i];
      if (hitElement(el, x, y, this.camera.zoom)) return el;
    }
    return null;
  }

  private eraseAt(x: number, y: number) {
    for (let i = this.elements.length - 1; i >= 0; i--) {
      if (hitElement(this.elements[i], x, y, this.camera.zoom, 0.6)) {
        const removed = this.elements.splice(i, 1)[0];
        this.selection.delete(removed.id);
        this.pathCache.delete(removed.id);
        this.emitSelection();
        this.invalidate();
        return;
      }
    }
  }

  private snapshotSelection(): Map<string, DrawElement> {
    const map = new Map<string, DrawElement>();
    for (const el of this.elements) {
      if (this.selection.has(el.id)) map.set(el.id, JSON.parse(JSON.stringify(el)));
    }
    return map;
  }

  private rebuildCache() {
    this.pathCache.clear();
  }

  private emitSelection() {
    const single =
      this.selection.size === 1
        ? this.elements.find((el) => this.selection.has(el.id)) ?? null
        : null;
    this.cb.onSelection(
      this.selection.size,
      this.canResizeSelection(),
      single ? { ...single.style } : null,
      single?.type ?? null,
    );
  }

  private canResizeSelection(): boolean {
    if (this.selection.size === 0) return false;
    const items = this.elements.filter((e) => this.selection.has(e.id));
    return items.some((e) => e.type !== "text");
  }

  private emitHistory() {
    this.cb.onHistory({ canUndo: this.hIndex > 0, canRedo: this.hIndex < this.history.length - 1 });
  }

  private pushHistory() {
    const snap = JSON.stringify(this.elements);
    if (snap === this.history[this.hIndex]) return;
    this.history = this.history.slice(0, this.hIndex + 1);
    this.history.push(snap);
    if (this.history.length > 70) this.history.shift();
    this.hIndex = this.history.length - 1;
    this.emitHistory();
  }

  private schedulePersist(delay = 400) {
    this.touched = true;
    const path = this.docPath;
    if (!path) return;
    window.clearTimeout(this.persistTimer);
    this.persistTimer = window.setTimeout(() => {
      if (this.docPath === path) this.flushPersist();
    }, delay);
  }

  /** Commit element edits synchronously so a quit or note switch can never lose the last stroke. */
  private persistNow() {
    this.touched = true;
    this.flushPersist();
  }

  private updateCursor() {
    const p = { x: this.hoverX, y: this.hoverY };
    let cursor = "default";
    if (this.spaceHeld || this.tool === "hand") cursor = "grab";
    else if (
      this.tool === "draw" ||
      this.tool === "highlighter" ||
      this.tool === "eraser" ||
      this.tool === "curveArrow"
    )
      cursor = "crosshair";
    else if (this.tool === "text") cursor = "text";
    else if (this.tool === "select") {
      cursor = "default";
      const w = screenToWorld(this.camera, p.x, p.y);
      const b = this.selectionBounds();
      if (b && this.selection.size) {
        for (const hp of this.handlePoints(b)) {
          if (this.selection.size === 1) {
            const single = this.elements.find((e) => this.selection.has(e.id));
            if (single?.type === "line" || single?.type === "arrow") {
              if (single.points) {
                const pts: { x: number; y: number }[] = [
                  { x: single.points[0][0], y: single.points[0][1] },
                  { x: single.points[1][0], y: single.points[1][1] },
                ];
                if (single.curve) pts.push({ x: single.curve[0], y: single.curve[1] });
                for (const pt of pts) {
                  const s = worldToScreen(this.camera, pt.x, pt.y);
                  if (Math.hypot(s.x - p.x, s.y - p.y) < 10) {
                    cursor = "crosshair";
                  }
                }
              }
              continue;
            }
            if (single?.type === "text") continue;
          }
          const s = worldToScreen(this.camera, hp.x, hp.y);
          if (Math.hypot(s.x - p.x, s.y - p.y) < 10) {
            cursor =
              hp.handle === "nw" || hp.handle === "se" ? "nwse-resize" : "nesw-resize";
          }
        }
      }
      if (cursor === "default" && this.pick(w.x, w.y)) cursor = "move";
    }
    this.canvas.style.cursor = cursor;
    if (this.action?.kind === "pan") this.canvas.style.cursor = "grabbing";
  }

  private focusCanvas() {
    const host = this.canvas.closest("[data-canvas-host]") as HTMLElement | null;
    host?.focus({ preventScroll: true });
  }

  /* ------------------------------ public ops ------------------------------ */

  undo() {
    if (this.hIndex <= 0) return;
    this.hIndex--;
    this.elements = JSON.parse(this.history[this.hIndex]) as DrawElement[];
    this.selection.clear();
    this.pathCache.clear();
    this.emitSelection();
    this.emitHistory();
    this.schedulePersist(100);
    this.invalidate();
  }

  redo() {
    if (this.hIndex >= this.history.length - 1) return;
    this.hIndex++;
    this.elements = JSON.parse(this.history[this.hIndex]) as DrawElement[];
    this.selection.clear();
    this.pathCache.clear();
    this.emitSelection();
    this.emitHistory();
    this.schedulePersist(100);
    this.invalidate();
  }

  clearSelection() {
    if (!this.selection.size) return;
    this.selection.clear();
    this.emitSelection();
    this.invalidate();
  }

  flushPersist() {
    window.clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    if (this.touched && this.docPath) {
      this.cb.onChange(this.docPath, this.getDoc());
      this.touched = false;
    }
  }

  deleteSelection() {
    if (!this.selection.size) return;
    this.elements = this.elements.filter((el) => !this.selection.has(el.id));
    this.selection.clear();
    this.emitSelection();
    this.pushHistory();
    this.persistNow();
    this.invalidate();
  }

  duplicateSelection() {
    if (!this.selection.size) return;
    const copies: DrawElement[] = [];
    for (const el of this.elements) {
      if (!this.selection.has(el.id)) continue;
      const copy = JSON.parse(JSON.stringify(el)) as DrawElement;
      copy.id = uid();
      copy.version = 1;
      if (copy.points) copy.points = copy.points.map(([x, y, p]) => [x + 18, y + 18, p]);
      if (copy.curve) copy.curve = [copy.curve[0] + 18, copy.curve[1] + 18, 0.65];
      copy.x += 18;
      copy.y += 18;
      copies.push(copy);
    }
    this.elements.push(...copies);
    this.selection = new Set(copies.map((c) => c.id));
    this.emitSelection();
    this.pushHistory();
    this.persistNow();
    this.invalidate();
  }

  selectAll() {
    this.selection = new Set(this.elements.map((e) => e.id));
    this.emitSelection();
    this.invalidate();
  }

  addAssetAtScreen(assetId: string, sx: number, sy: number) {
    const size = 76;
    const w = screenToWorld(this.camera, sx, sy);
    // preload in the current ink colour
    getAssetImage(assetId, color(this.style.stroke, this.theme), () => this.invalidate());
    const el: DrawElement = {
      id: uid(),
      type: "icon",
      assetId,
      x: w.x - size / 2,
      y: w.y - size / 2,
      w: size,
      h: size,
      style: { ...this.style, fill: "none", opacity: 1 },
      seed: Math.floor(Math.random() * 1000),
      version: 1,
    };
    this.elements.push(el);
    this.selection = new Set([el.id]);
    this.internalSetTool("select");
    this.emitSelection();
    this.pushHistory();
    this.persistNow();
    this.invalidate();
    return el;
  }

  clear() {
    if (!this.elements.length) return;
    this.elements = [];
    this.selection.clear();
    this.pathCache.clear();
    this.emitSelection();
    this.pushHistory();
    this.persistNow();
    this.invalidate();
  }

  zoomToFit() {
    const b = unionBounds(this.elements.map(elementBounds));
    if (!b) {
      this.zoomTarget = {
        zoom: 1,
        sx: this.width / 2,
        sy: this.height / 2,
        wx: 0,
        wy: 0,
      };
      this.requestFrame();
      return;
    }
    const pad = 80;
    const zoom = clamp(
      Math.min((this.width - pad * 2) / Math.max(1, b.w), (this.height - pad * 2) / Math.max(1, b.h)),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    this.zoomTarget = { zoom, sx: this.width / 2, sy: this.height / 2, wx: cx, wy: cy };
    this.schedulePersist(1100);
    this.requestFrame();
  }

  setZoom(zoom: number) {
    const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const sx = this.width / 2;
    const sy = this.height / 2;
    const wx = (sx - this.camera.x) / this.camera.zoom;
    const wy = (sy - this.camera.y) / this.camera.zoom;
    this.zoomTarget = null;
    this.camera.zoom = next;
    this.camera.x = sx - wx * next;
    this.camera.y = sy - wy * next;
    this.cb.onZoom(this.camera.zoom);
    this.schedulePersist(800);
    this.invalidate();
  }

  zoomBy(factor: number) {
    this.setZoom(this.camera.zoom * factor);
  }

  async exportPng(): Promise<Uint8Array | null> {
    const b = unionBounds(this.elements.map(elementBounds));
    if (!b) return null;
    const scale = 2;
    const pad = 48;
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.ceil((b.w + pad * 2) * scale));
    cv.height = Math.max(1, Math.ceil((b.h + pad * 2) * scale));
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(scale, 0, 0, scale, (-b.x + pad) * scale, (-b.y + pad) * scale);
    ctx.fillStyle = PALETTE[this.theme].paper;
    ctx.fillRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    for (const el of this.elements) this.drawElementForExport(ctx, el);
    const blob = await new Promise<Blob | null>((resolve) => cv.toBlob(resolve, "image/png"));
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  }

  private drawElementForExport(ctx: CanvasRenderingContext2D, el: DrawElement) {
    const stroke = color(el.style.stroke, this.theme);
    const fill = fillColor(el.style.fill, this.theme);
    const b = elementBounds(el);
    ctx.save();
    ctx.globalAlpha = el.style.opacity ?? 1;
    if (el.type === "draw" && el.points) {
      const outline = getStroke(
        el.points.map(([x, y, p]) => ({ x, y, pressure: p })),
        {
          size: el.style.strokeWidth * 2.4 + 0.4,
          thinning: 0.55,
          smoothing: 0.56,
          streamline: 0.42,
          simulatePressure: false,
          last: true,
        },
      );
      ctx.beginPath();
      if (outline.length) {
        ctx.moveTo(outline[0][0], outline[0][1]);
        for (let i = 1; i < outline.length; i++) ctx.lineTo(outline[i][0], outline[i][1]);
        ctx.closePath();
        ctx.fillStyle = stroke;
        ctx.fill();
      }
    } else if (el.type === "rect") {
      this.roundRect(ctx, b.x, b.y, b.w, b.h, Math.min(9, b.w / 4, b.h / 4));
      if (fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = el.style.strokeWidth;
      ctx.stroke();
    } else if (el.type === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, Math.max(0.5, b.w / 2), Math.max(0.5, b.h / 2), 0, 0, Math.PI * 2);
      if (fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = el.style.strokeWidth;
      ctx.stroke();
    } else if (el.type === "diamond") {
      ctx.beginPath();
      ctx.moveTo(b.x + b.w / 2, b.y);
      ctx.lineTo(b.x + b.w, b.y + b.h / 2);
      ctx.lineTo(b.x + b.w / 2, b.y + b.h);
      ctx.lineTo(b.x, b.y + b.h / 2);
      ctx.closePath();
      if (fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = el.style.strokeWidth;
      ctx.stroke();
    } else if ((el.type === "line" || el.type === "arrow") && el.points?.length) {
      const [x1, y1] = el.points[0];
      const [x2, y2] = el.points[1] ?? el.points[0];
      const curve = el.curve;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = el.style.strokeWidth;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      if (curve) ctx.quadraticCurveTo(curve[0], curve[1], x2, y2);
      else ctx.lineTo(x2, y2);
      ctx.stroke();
      if (el.type === "arrow") {
        const angle = curve
          ? Math.atan2(y2 - curve[1], x2 - curve[0])
          : Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(11, el.style.strokeWidth * 3.4);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(angle - 0.42), y2 - head * Math.sin(angle - 0.42));
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(angle + 0.42), y2 - head * Math.sin(angle + 0.42));
        ctx.stroke();
      }
    } else if (el.type === "icon" && el.assetId) {
      const img = getAssetImage(el.assetId, stroke, () => {});
      if (img) ctx.drawImage(img, b.x, b.y, Math.max(1, b.w), Math.max(1, b.h));
    } else if (el.type === "text") {
      const fontSize = el.fontSize ?? 22;
      ctx.fillStyle = stroke;
      ctx.font = `500 ${fontSize}px "JetBrains Mono", monospace`;
      ctx.textBaseline = "top";
      (el.text ?? "").split("\n").forEach((line, i) => {
        ctx.fillText(line, b.x + 2, b.y + 2 + i * fontSize * 1.4);
      });
    }
    ctx.restore();
  }

  /** test / benchmark hooks */
  debugLoad(count: number) {
    const els: DrawElement[] = [];
    for (let i = 0; i < count; i++) {
      const type = (["rect", "ellipse", "draw", "arrow", "text"] as ElementType[])[i % 5];
      const x = (i % 40) * 90;
      const y = Math.floor(i / 40) * 90;
      els.push({
        id: `bench-${i}`,
        type,
        x,
        y,
        w: 64,
        h: 48,
        points:
          type === "draw"
            ? ([[x, y + 24, 0.5], [x + 20, y + 10, 0.8], [x + 40, y + 30, 0.6], [x + 60, y + 14, 0.4]] as Point[])
            : type === "arrow"
              ? ([[x, y, 0.6], [x + 60, y + 40, 0.6]] as Point[])
              : undefined,
        text: type === "text" ? "note" : undefined,
        fontSize: type === "text" ? 18 : undefined,
        style: {
          stroke: i % 2 ? "ink" : "accent",
          fill: i % 3 === 0 ? "ink" : "none",
          strokeWidth: 2.2,
          opacity: 1,
        },
        seed: i,
        version: 1,
      });
    }
    this.elements = els;
    this.pathCache.clear();
    this.invalidate();
  }

  debugCamera() {
    return { ...this.camera, width: this.width, height: this.height };
  }
}
