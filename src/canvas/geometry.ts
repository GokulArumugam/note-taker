import type { Camera, DrawElement, Point } from "../lib/types";

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 5;

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

export function pointsBounds(points: Point[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function elementBounds(el: DrawElement): Bounds {
  if (el.type === "draw" || el.type === "line" || el.type === "arrow") {
    if (el.points && el.points.length) {
      const b = pointsBounds(el.points);
      if (el.curve) return unionBounds([b, { x: el.curve[0], y: el.curve[1], w: 0, h: 0 }]) ?? b;
      return b;
    }
  }
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

export function normalizeBounds(el: DrawElement): DrawElement {
  if ((el.type === "draw" || el.type === "line" || el.type === "arrow") && el.points?.length) {
    const b = elementBounds(el);
    return { ...el, x: b.x, y: b.y, w: b.w, h: b.h };
  }
  return el;
}

export function quadPoint(
  p0: [number, number],
  c: [number, number],
  p1: [number, number],
  t: number,
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0],
    y: u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1],
  };
}

export function unionBounds(list: Bounds[]): Bounds | null {
  if (!list.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of list) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function translateElement(el: DrawElement, dx: number, dy: number): DrawElement {
  const next: DrawElement = { ...el, x: el.x + dx, y: el.y + dy, version: el.version + 1 };
  if (el.points) next.points = el.points.map(([x, y, p]) => [x + dx, y + dy, p] as Point);
  if (el.curve) next.curve = [el.curve[0] + dx, el.curve[1] + dy, el.curve[2] ?? 0.65];
  return next;
}

export function scaleElement(el: DrawElement, ax: number, ay: number, sx: number, sy: number): DrawElement {
  const next: DrawElement = {
    ...el,
    x: ax + (el.x - ax) * sx,
    y: ay + (el.y - ay) * sy,
    w: Math.max(1, el.w * sx),
    h: Math.max(1, el.h * sy),
    version: el.version + 1,
  };
  if (el.points) {
    next.points = el.points.map(
      ([x, y, p]) => [ax + (x - ax) * sx, ay + (y - ay) * sy, p] as Point,
    );
  }
  if (el.curve) {
    next.curve = [
      ax + (el.curve[0] - ax) * sx,
      ay + (el.curve[1] - ay) * sy,
      el.curve[2] ?? 0.65,
    ];
  }
  return next;
}

export function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
  t = clamp(t, 0, 1);
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

export function hitElement(
  el: DrawElement,
  x: number,
  y: number,
  zoom: number,
  pad = 1,
): boolean {
  const b = elementBounds(el);
  const slop = Math.max(5 / zoom, (el.style?.strokeWidth ?? 2) / 2 + 2 / zoom);
  if (el.type === "draw" && el.points) {
    if (
      x < b.x - slop ||
      y < b.y - slop ||
      x > b.x + b.w + slop ||
      y > b.y + b.h + slop
    )
      return false;
    for (let i = 1; i < el.points.length; i++) {
      const [x1, y1] = el.points[i - 1];
      const [x2, y2] = el.points[i];
      if (distanceToSegment(x, y, x1, y1, x2, y2) < slop) return true;
    }
    if (el.points.length === 1) {
      return Math.hypot(x - el.points[0][0], y - el.points[0][1]) < slop;
    }
    return false;
  }
  if (el.type === "line" || el.type === "arrow") {
    const p = el.points;
    if (p && p.length >= 2) {
      if (el.curve) {
        let prev = quadPoint([p[0][0], p[0][1]], [el.curve[0], el.curve[1]], [p[1][0], p[1][1]], 0);
        for (let i = 1; i <= 24; i++) {
          const cur = quadPoint(
            [p[0][0], p[0][1]],
            [el.curve[0], el.curve[1]],
            [p[1][0], p[1][1]],
            i / 24,
          );
          if (distanceToSegment(x, y, prev.x, prev.y, cur.x, cur.y) < slop + 2 / zoom) {
            return true;
          }
          prev = cur;
        }
        return false;
      }
      return distanceToSegment(x, y, p[0][0], p[0][1], p[1][0], p[1][1]) < slop + 2 / zoom;
    }
  }
  if (el.type === "ellipse") {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const rx = Math.max(b.w / 2, 1);
    const ry = Math.max(b.h / 2, 1);
    const v = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    return v <= 1 + slop / Math.max(rx, ry);
  }
  return (
    x >= b.x - slop * pad &&
    y >= b.y - slop * pad &&
    x <= b.x + b.w + slop * pad &&
    y <= b.y + b.h + slop * pad
  );
}

export function rectsIntersect(a: Bounds, b: Bounds): boolean {
  return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
}

export function screenToWorld(cam: Camera, sx: number, sy: number) {
  return { x: (sx - cam.x) / cam.zoom, y: (sy - cam.y) / cam.zoom };
}

export function worldToScreen(cam: Camera, wx: number, wy: number) {
  return { x: wx * cam.zoom + cam.x, y: wy * cam.zoom + cam.y };
}

export function visibleWorld(cam: Camera, width: number, height: number): Bounds {
  const a = screenToWorld(cam, 0, 0);
  const b = screenToWorld(cam, width, height);
  return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
}

export function snapAngle(x0: number, y0: number, x1: number, y1: number, step = Math.PI / 12) {
  const angle = Math.atan2(y1 - y0, x1 - x0);
  const snapped = Math.round(angle / step) * step;
  const len = Math.hypot(x1 - x0, y1 - y0);
  return {
    x: x0 + Math.cos(snapped) * len,
    y: y0 + Math.sin(snapped) * len,
  };
}

export function measuredTextSize(
  text: string,
  fontSize: number,
  ctx?: CanvasRenderingContext2D,
): { w: number; h: number } {
  const lines = text.split("\n");
  let width = 0;
  if (ctx) {
    ctx.save();
    ctx.font = `500 ${fontSize}px "JetBrains Mono", monospace`;
    for (const line of lines) width = Math.max(width, ctx.measureText(line).width);
    ctx.restore();
  } else {
    width = Math.max(...lines.map((l) => l.length * fontSize * 0.6), fontSize);
  }
  return { w: Math.max(24, width + 4), h: Math.max(fontSize, lines.length * fontSize * 1.35) };
}
