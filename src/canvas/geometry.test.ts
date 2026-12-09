import { describe, expect, it } from "vitest";
import type { DrawElement, ElementStyle } from "../lib/types";
import {
  elementBounds,
  hitElement,
  normalizeBounds,
  pointsBounds,
  scaleElement,
  snapAngle,
  translateElement,
  unionBounds,
} from "./geometry";

const style: ElementStyle = {
  stroke: "ink",
  fill: "none",
  strokeWidth: 2,
  opacity: 1,
};

function el(partial: Partial<DrawElement>): DrawElement {
  return {
    id: "e",
    type: "rect",
    x: 10,
    y: 20,
    w: 100,
    h: 60,
    style,
    seed: 1,
    version: 1,
    ...partial,
  };
}

describe("bounds", () => {
  it("computes point bounds", () => {
    expect(pointsBounds([[5, 7, 0.5], [-2, 20, 0.5], [9, 3, 0.5]])).toEqual({
      x: -2,
      y: 3,
      w: 11,
      h: 17,
    });
  });

  it("unions selections and handles empty ones", () => {
    expect(unionBounds([])).toBeNull();
    expect(
      unionBounds([
        { x: 0, y: 0, w: 10, h: 10 },
        { x: 20, y: 5, w: 5, h: 5 },
      ]),
    ).toEqual({ x: 0, y: 0, w: 25, h: 10 });
  });

  it("normalizes point-based elements to their real bounds", () => {
    const e = el({ type: "draw", points: [[30, 40, 0.5], [10, 80, 0.5]] });
    const n = normalizeBounds(e);
    expect(n.x).toBe(10);
    expect(n.y).toBe(40);
    expect(n.w).toBe(20);
    expect(n.h).toBe(40);
  });
});

describe("transforms", () => {
  it("translates points and increments the version", () => {
    const e = el({ type: "arrow", points: [[0, 0, 0.5], [10, 10, 0.5]] });
    const moved = translateElement(e, 5, -3);
    expect(moved.x).toBe(15);
    expect(moved.y).toBe(17);
    expect(moved.points).toEqual([[5, -3, 0.5], [15, 7, 0.5]]);
    expect(moved.version).toBe(2);
  });

  it("scales around an anchor", () => {
    const e = el({ x: 10, y: 10, w: 20, h: 20 });
    const scaled = scaleElement(e, 10, 10, 2, 3);
    expect(scaled.x).toBe(10);
    expect(scaled.y).toBe(10);
    expect(scaled.w).toBe(40);
    expect(scaled.h).toBe(60);
  });
});

describe("hit testing", () => {
  it("hits inside a rectangle and misses outside", () => {
    const e = el({});
    expect(hitElement(e, 50, 50, 1)).toBe(true);
    expect(hitElement(e, 500, 500, 1)).toBe(false);
  });

  it("tests ellipses with the ellipse equation", () => {
    const e = el({ type: "ellipse", x: 0, y: 0, w: 100, h: 50 });
    expect(hitElement(e, 50, 25, 1)).toBe(true);
    expect(hitElement(e, 2, 2, 1)).toBe(false);
  });

  it("hits ink near its polyline but not far away", () => {
    const e = el({
      type: "draw",
      points: [[0, 0, 0.5], [100, 0, 0.5], [100, 100, 0.5]],
    });
    e.w = 100;
    e.h = 100;
    expect(hitElement(e, 50, 3, 1)).toBe(true);
    expect(hitElement(e, 50, 40, 1)).toBe(false);
  });

  it("hits an arrow along its segment", () => {
    const e = el({ type: "arrow", points: [[0, 0, 0.5], [100, 100, 0.5]] });
    expect(hitElement(e, 50, 50, 1)).toBe(true);
    expect(hitElement(e, 50, 70, 1)).toBe(false);
  });

  it("hits a curved arrow along the bezier", () => {
    const e = el({
      type: "arrow",
      points: [[0, 100, 0.5], [100, 100, 0.5]],
      curve: [50, 0, 0.5],
    });
    // quadratic midpoint of these points is y = 50
    expect(hitElement(e, 50, 50, 1)).toBe(true);
    expect(hitElement(e, 50, 95, 1)).toBe(false);
    expect(elementBounds(e).y).toBe(0);
    expect(elementBounds(e).h).toBe(100);
  });
});

describe("snapAngle", () => {
  it("snaps to 15 degree increments", () => {
    const p = snapAngle(0, 0, 100, 3);
    expect(Math.atan2(p.y, p.x)).toBeCloseTo(0, 5);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(Math.hypot(100, 3), 5);
    const q = snapAngle(0, 0, 100, 100);
    expect(Math.atan2(q.y, q.x)).toBeCloseTo(Math.PI / 4, 5);
  });
});
