import type { Theme } from "../lib/types";

/**
 * Strictly monochrome. Tokens are semantic names kept from older drawings so
 * existing sketches still open: every colour is now a shade of ink.
 */
export const PALETTE = {
  dark: {
    paper: "#050505",
    paperSoft: "#0b0b0b",
    ink: "#f2f2f2",
    muted: "#8c8c8c",
    accent: "#d8d8d8",
    warn: "#bdbdbd",
    rose: "#e6e6e6",
    violet: "#c9c9c9",
    grid: "rgba(255, 255, 255, 0.13)",
    selection: "#ffffff",
    selectionSoft: "rgba(255, 255, 255, 0.06)",
    inkFill: "rgba(255, 255, 255, 0.07)",
    accentFill: "rgba(255, 255, 255, 0.11)",
    warnFill: "rgba(255, 255, 255, 0.04)",
  },
  light: {
    paper: "#ffffff",
    paperSoft: "#f4f4f4",
    ink: "#111111",
    muted: "#767676",
    accent: "#333333",
    warn: "#555555",
    rose: "#222222",
    violet: "#454545",
    grid: "rgba(0, 0, 0, 0.13)",
    selection: "#000000",
    selectionSoft: "rgba(0, 0, 0, 0.05)",
    inkFill: "rgba(0, 0, 0, 0.06)",
    accentFill: "rgba(0, 0, 0, 0.1)",
    warnFill: "rgba(0, 0, 0, 0.03)",
  },
} as const;

export type ColorToken = "ink" | "muted" | "accent" | "warn" | "rose" | "violet";
export type FillToken = "none" | "ink" | "accent" | "warn";

export const STROKE_SWATCHES: { token: ColorToken; label: string }[] = [
  { token: "ink", label: "Ink" },
  { token: "accent", label: "Light ink" },
  { token: "muted", label: "Gray" },
];

export const FILL_SWATCHES: { token: FillToken; label: string }[] = [
  { token: "none", label: "None" },
  { token: "ink", label: "Tint" },
  { token: "accent", label: "Strong tint" },
];

const FILL_MAP: Record<Theme, Record<string, string>> = {
  dark: {
    none: "transparent",
    ink: "rgba(255, 255, 255, 0.07)",
    accent: "rgba(255, 255, 255, 0.13)",
    warn: "rgba(255, 255, 255, 0.04)",
  },
  light: {
    none: "transparent",
    ink: "rgba(0, 0, 0, 0.06)",
    accent: "rgba(0, 0, 0, 0.11)",
    warn: "rgba(0, 0, 0, 0.03)",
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
