import type { Theme } from "../lib/types";

/**
 * Antigravity-calibrated diagram palette.
 * Dark mode avoids pure #000/#FFF halation; light mode maintains crisp AA/AAA legibility.
 */
export const PALETTE = {
  dark: {
    paper: "#12151B",
    paperSoft: "#181C24",
    ink: "#DCE2EC",
    muted: "#909BAE",
    accent: "#6090F8",
    warn: "#E2A856",
    rose: "#E57A8D",
    violet: "#A18BF5",
    grid: "rgba(255, 255, 255, 0.085)",
    selection: "#6090F8",
    selectionSoft: "rgba(96, 144, 248, 0.12)",
    inkFill: "rgba(220, 226, 236, 0.075)",
    accentFill: "rgba(96, 144, 248, 0.14)",
    warnFill: "rgba(226, 168, 86, 0.11)",
  },
  light: {
    paper: "#FCFCFE",
    paperSoft: "#F3F5F8",
    ink: "#161B26",
    muted: "#4F5A70",
    accent: "#2563EB",
    warn: "#B45309",
    rose: "#BE123C",
    violet: "#6D28D9",
    grid: "rgba(15, 23, 42, 0.10)",
    selection: "#2563EB",
    selectionSoft: "rgba(37, 99, 235, 0.09)",
    inkFill: "rgba(22, 27, 38, 0.055)",
    accentFill: "rgba(37, 99, 235, 0.10)",
    warnFill: "rgba(180, 83, 9, 0.08)",
  },
} as const;

export type ColorToken = "ink" | "muted" | "accent" | "warn" | "rose" | "violet";
export type FillToken = "none" | "ink" | "accent" | "warn";

export const STROKE_SWATCHES: { token: ColorToken; label: string }[] = [
  { token: "ink", label: "Ink" },
  { token: "muted", label: "Slate" },
  { token: "accent", label: "Accent" },
];

export const FILL_SWATCHES: { token: FillToken; label: string }[] = [
  { token: "none", label: "None" },
  { token: "ink", label: "Subtle tint" },
  { token: "accent", label: "Accent tint" },
];

const FILL_MAP: Record<Theme, Record<string, string>> = {
  dark: {
    none: "transparent",
    ink: "rgba(220, 226, 236, 0.075)",
    accent: "rgba(96, 144, 248, 0.14)",
    warn: "rgba(226, 168, 86, 0.11)",
  },
  light: {
    none: "transparent",
    ink: "rgba(22, 27, 38, 0.055)",
    accent: "rgba(37, 99, 235, 0.10)",
    warn: "rgba(180, 83, 9, 0.08)",
  },
};

export function color(token: string, theme: Theme): string {
  const p = PALETTE[theme] as Record<string, string>;
  return p[token] ?? token;
}

export function fillColor(token: string, theme: Theme): string {
  return FILL_MAP[theme][token] ?? token;
}

export function isToken(value: string): value is ColorToken {
  return ["ink", "muted", "accent", "warn", "rose", "violet"].includes(value);
}
