import { describe, expect, it } from "vitest";
import { fuzzyScore, highlightRanges } from "./fuzzy";

describe("fuzzyScore", () => {
  it("prefers exact title prefixes", () => {
    const exact = fuzzyScore("rust", "Rust Ownership")!;
    const scattered = fuzzyScore("rust", "Reuse useful structures")!;
    expect(exact).toBeGreaterThan(scattered);
  });

  it("matches subsequences", () => {
    expect(fuzzyScore("sys th", "Systems Thinking")).not.toBeNull();
    expect(fuzzyScore("xyz", "Systems Thinking")).toBeNull();
  });

  it("matches folders in a path", () => {
    expect(fuzzyScore("learning", "Learning/Rust Ownership")).not.toBeNull();
  });

  it("returns zero for an empty query", () => {
    expect(fuzzyScore("", "anything")).toBe(0);
  });
});

describe("highlightRanges", () => {
  it("finds every direct occurrence", () => {
    expect(highlightRanges("ab", "ab-ab")).toEqual([
      [0, 2],
      [3, 5],
    ]);
  });

  it("falls back to character positions", () => {
    const ranges = highlightRanges("stm", "Systems");
    expect(ranges.length).toBe(3);
    expect(ranges[0][0]).toBeLessThan(ranges[1][0]);
  });
});
