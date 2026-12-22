export type Theme = "dark" | "light";
export type EditorFontFamily = "sans" | "mono";

export interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: TreeNode[];
}

export interface Tab {
  path: string;
  title: string;
  content: string;
  savedContent: string;
  /** Fingerprint of the file the editor started from. */
  version: string;
  /** Bumped when the content is replaced from disk, so the editor reloads. */
  rev: number;
  dirty: boolean;
  drawing: DrawingDoc | null;
  drawingLoaded: boolean;
  drawingDirty: boolean;
  scrollTop: number;
}

/** A validated folder, ready to show. */
export interface VaultInfo {
  path: string;
  name: string;
  tree: TreeNode[];
  notes: number;
  otherFiles: number;
  writable: boolean;
}

export interface NoteFile {
  content: string;
  version: string;
}

export interface SaveResult {
  version: string;
  conflictCopy: string | null;
}

export type SavePhase = "idle" | "saving" | "saved" | "error";

export interface SearchHit {
  path: string;
  title: string;
  snippet: string;
  score: number;
}

export interface AppConfig {
  vault: string | null;
  theme: Theme;
  recentVaults: string[];
  /** Last vault, when it cannot be found right now. */
  missingVault?: string | null;
  lastTabs?: string[];
  lastActive?: string | null;
  editorFontSize?: number;
  editorFontFamily?: EditorFontFamily;
  splitRatio?: number;
}

/* ---------- drawing document ---------- */

export type Tool =
  | "select"
  | "hand"
  | "draw"
  | "highlighter"
  | "rect"
  | "ellipse"
  | "diamond"
  | "arrow"
  | "curveArrow"
  | "line"
  | "text"
  | "eraser";

export type ElementType =
  | "draw"
  | "rect"
  | "ellipse"
  | "diamond"
  | "arrow"
  | "line"
  | "text"
  | "icon";

export interface ElementStyle {
  stroke: string;
  fill: string;
  strokeWidth: number;
  opacity: number;
}

/** [x, y, pressure] in note-space */
export type Point = [number, number, number];

export interface DrawElement {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  w: number;
  h: number;
  points?: Point[];
  /** Absolute quadratic bezier control point (arrows only). */
  curve?: Point;
  text?: string;
  fontSize?: number;
  /** Asset library id for icon elements. */
  assetId?: string;
  style: ElementStyle;
  seed: number;
  version: number;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface DrawingDoc {
  version: 1;
  elements: DrawElement[];
  camera: Camera | null;
}
