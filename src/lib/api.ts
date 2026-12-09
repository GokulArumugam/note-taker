import type { AppConfig, DrawingDoc, EntitlementStatus, SearchHit, TreeNode } from "./types";

const hasTauri =
  typeof window !== "undefined" &&
  "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>);

export const isTauri = hasTauri;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

/* ------------------------------------------------------------------ */
/*  Backend bridge                                                     */
/* ------------------------------------------------------------------ */

export const api = {
  async getConfig(): Promise<AppConfig> {
    if (!hasTauri) return mock.getConfig();
    return invoke<AppConfig>("get_config");
  },

  async setConfig(patch: Partial<AppConfig>): Promise<void> {
    if (!hasTauri) return mock.setConfig(patch);
    return invoke<void>("set_config", { patch });
  },

  async getEntitlements(): Promise<EntitlementStatus> {
    if (!hasTauri) return mock.getEntitlements();
    return invoke<EntitlementStatus>("get_entitlements");
  },

  async activateLicense(key: string): Promise<EntitlementStatus> {
    if (!hasTauri) return mock.activateLicense(key);
    return invoke<EntitlementStatus>("activate_license", { key });
  },

  async deactivateLicense(): Promise<EntitlementStatus> {
    if (!hasTauri) return mock.deactivateLicense();
    return invoke<EntitlementStatus>("deactivate_license");
  },

  async pickVault(): Promise<string | null> {
    if (!hasTauri) return mock.pickVault();
    return invoke<string | null>("pick_vault");
  },

  async defaultVault(): Promise<string> {
    if (!hasTauri) return mock.defaultVault();
    return invoke<string>("default_vault");
  },

  async listTree(vault: string): Promise<TreeNode[]> {
    if (!hasTauri) return mock.listTree();
    return invoke<TreeNode[]>("list_tree", { vault });
  },

  async readNote(vault: string, path: string): Promise<string> {
    if (!hasTauri) return mock.readNote(path);
    return invoke<string>("read_note", { vault, path });
  },

  async writeNote(vault: string, path: string, content: string): Promise<void> {
    if (!hasTauri) return mock.writeNote(path, content);
    return invoke<void>("write_note", { vault, path, content });
  },

  async createNote(vault: string, dir: string, name: string): Promise<string> {
    if (!hasTauri) return mock.createNote(dir, name);
    return invoke<string>("create_note", { vault, dir, name });
  },

  async createFolder(vault: string, dir: string, name: string): Promise<string> {
    if (!hasTauri) return mock.createFolder(dir, name);
    return invoke<string>("create_folder", { vault, dir, name });
  },

  async renameEntry(vault: string, path: string, newName: string): Promise<string> {
    if (!hasTauri) return mock.renameEntry(path, newName);
    return invoke<string>("rename_entry", { vault, path, newName });
  },

  async deleteEntry(vault: string, path: string): Promise<void> {
    if (!hasTauri) return mock.deleteEntry(path);
    return invoke<void>("delete_entry", { vault, path });
  },

  async search(vault: string, query: string): Promise<SearchHit[]> {
    if (!hasTauri) return mock.search(query);
    return invoke<SearchHit[]>("search_notes", { vault, query });
  },

  async loadDrawing(vault: string, notePath: string): Promise<DrawingDoc | null> {
    if (!hasTauri) return mock.loadDrawing(notePath);
    const raw = await invoke<string | null>("load_drawing", { vault, notePath });
    if (!raw) return null;
    try {
      return JSON.parse(raw) as DrawingDoc;
    } catch {
      return null;
    }
  },

  async saveDrawing(vault: string, notePath: string, doc: DrawingDoc): Promise<void> {
    if (!hasTauri) return mock.saveDrawing(notePath, doc);
    return invoke<void>("save_drawing", { vault, notePath, json: JSON.stringify(doc) });
  },

  async saveImage(vault: string, bytes: Uint8Array, ext: string): Promise<string> {
    if (!hasTauri) return mock.saveImage(bytes, ext);
    return invoke<string>("save_image", {
      vault,
      bytes: Array.from(bytes),
      ext,
    });
  },

  async readImage(vault: string, path: string): Promise<string> {
    if (!hasTauri) return mock.readImage(path);
    return invoke<string>("read_image", { vault, path });
  },

  async savePng(suggestedName: string, bytes: Uint8Array): Promise<string | null> {
    if (!hasTauri) return mock.savePng(suggestedName, bytes);
    return invoke<string | null>("save_png", {
      suggestedName,
      bytes: Array.from(bytes),
    });
  },

  async reveal(vault: string, path: string): Promise<void> {
    if (!hasTauri) return;
    return invoke<void>("reveal_entry", { vault, path });
  },

  async openExternal(url: string): Promise<void> {
    if (!hasTauri) {
      window.open(url, "_blank", "noopener");
      return;
    }
    return invoke<void>("open_external", { url });
  },

  async countWords(vault: string): Promise<{ notes: number; words: number }> {
    if (!hasTauri) return mock.countWords();
    return invoke<{ notes: number; words: number }>("vault_stats", { vault });
  },
};

/* ------------------------------------------------------------------ */
/*  Browser mock — lets the exact UI run in Vite for tests & previews  */
/* ------------------------------------------------------------------ */

const SEED: Record<string, string> = {
  "Welcome to Note Taker.md": `# Welcome to Note Taker

A quiet place to write and draw. Formatting stays out of the way: use the toolbar, not syntax.

## The loop

1. Write one idea in plain text.
2. Sketch it on the canvas beside you.
3. Close the note. It is already saved.

## Formatting

**Bold**, *italic*, bullet lists, numbered lists, links and real code blocks all live in the toolbar above the page.

\`\`\`rust
fn main() {
    println!("notes + diagrams");
}
\`\`\`

## Canvas

- **V** select, **P** pen, **T** text, **C** curved arrow
- **space**-drag to pan, **⌘scroll** to zoom
- open **Assets** for Kafka, Spark, Snowflake, Databricks, Airflow, Hive and more

Everything is a plain file on disk; the editor simply hides the formatting.
`,

  "Data Platform Sketch.md": `# Data Platform Sketch

Events land in Kafka, Spark transforms them, Snowflake serves the analysts.

\`\`\`sql
select customer_id, sum(amount) as revenue
from orders
where order_ts >= current_date - 7
group by customer_id;
\`\`\`

The board on the right is a starter: replace the pieces with your real platform. Open **Assets** for icons of Spark, Kafka, Databricks, Snowflake, Airflow, Hive, databases, tables, queues and services.

[Airflow documentation](https://airflow.apache.org/docs/)
`,

  "Data/Airflow DAG.md": `# Airflow DAG

A daily batch job with retries and a data quality gate.

\`\`\`python
from airflow import DAG
from airflow.operators.python import PythonOperator
from datetime import datetime

with DAG(
    "orders_daily",
    schedule="@daily",
    start_date=datetime(2026, 1, 1),
    catchup=False,
    retries=2,
) as dag:
    extract = PythonOperator(task_id="extract", python_callable=extract_orders)
    transform = PythonOperator(task_id="transform", python_callable=clean_orders)
    publish = PythonOperator(task_id="publish", python_callable=publish_marts)

    extract >> transform >> publish
\`\`\`

## Checklist

- tasks are idempotent
- retries are explicit
- a quality gate runs before publishing
`,

  "Learning/How I Learn.md": `# How I Learn

The goal is not to capture everything. It is to make one durable connection per session.

## The loop

1. **Encounter** — read, watch, listen.
2. **Reduce** — rewrite it in ten lines.
3. **Draw** — sketch the moving parts on the board.
4. **Retrieve** — close the note, say it aloud, then check.

> Understanding is a compression algorithm. If it does not get smaller, it did not happen.

## Rules

- One idea per note.
- Ten-line limit per source.
- Keep the drawing and the text together.
`,

  "Learning/Rust Ownership.md": `# Rust Ownership

Ownership answers: *who frees this memory, and when?*

## The three rules

1. Every value has exactly one **owner**.
2. Only one owner at a time.
3. When the owner goes out of scope, the value is **dropped**.

\`\`\`rust
fn main() {
    let name = String::from("Note Taker");
    let moved = name;          // ownership moves
    // println!("{name}");     // compile error
    println!("{moved}");
}
\`\`\`

## Borrowing

A borrow is a temporary lens into a value. Many readers **or** one writer, never both.

- \`&T\` — shared, read-only, many allowed.
- \`&mut T\` — exclusive, one at a time.
`,
};

const SEED_DRAWINGS: Record<string, DrawingDoc> = {
  "Data Platform Sketch.md": {
    version: 1,
    camera: { x: 16, y: 52, zoom: 0.9 },
    elements: [
      {
        id: "p1",
        type: "text",
        x: 30,
        y: 16,
        w: 380,
        h: 30,
        text: "batch pipeline",
        fontSize: 20,
        style: { stroke: "ink", fill: "transparent", strokeWidth: 2, opacity: 1 },
        seed: 3,
        version: 1,
      },
      {
        id: "p2",
        type: "icon",
        assetId: "apachekafka",
        x: 38,
        y: 132,
        w: 74,
        h: 74,
        style: { stroke: "ink", fill: "none", strokeWidth: 2, opacity: 1 },
        seed: 11,
        version: 1,
      },
      {
        id: "p3",
        type: "text",
        x: 44,
        y: 214,
        w: 90,
        h: 20,
        text: "events",
        fontSize: 13,
        style: { stroke: "muted", fill: "transparent", strokeWidth: 2, opacity: 1 },
        seed: 5,
        version: 1,
      },
      {
        id: "p4",
        type: "arrow",
        x: 118,
        y: 168,
        w: 76,
        h: 0,
        points: [[118, 168, 0.65], [194, 168, 0.65]],
        style: { stroke: "muted", fill: "none", strokeWidth: 2, opacity: 1 },
        seed: 7,
        version: 1,
      },
      {
        id: "p5",
        type: "icon",
        assetId: "apachespark",
        x: 198,
        y: 132,
        w: 74,
        h: 74,
        style: { stroke: "ink", fill: "none", strokeWidth: 2, opacity: 1 },
        seed: 13,
        version: 1,
      },
      {
        id: "p6",
        type: "text",
        x: 196,
        y: 214,
        w: 100,
        h: 20,
        text: "transform",
        fontSize: 13,
        style: { stroke: "muted", fill: "transparent", strokeWidth: 2, opacity: 1 },
        seed: 17,
        version: 1,
      },
      {
        id: "p7",
        type: "arrow",
        x: 278,
        y: 168,
        w: 76,
        h: 0,
        curve: [316, 128, 0.65],
        points: [[278, 168, 0.65], [354, 168, 0.65]],
        style: { stroke: "muted", fill: "none", strokeWidth: 2, opacity: 1 },
        seed: 19,
        version: 1,
      },
      {
        id: "p8",
        type: "icon",
        assetId: "snowflake",
        x: 358,
        y: 132,
        w: 74,
        h: 74,
        style: { stroke: "ink", fill: "none", strokeWidth: 2, opacity: 1 },
        seed: 23,
        version: 1,
      },
      {
        id: "p9",
        type: "text",
        x: 368,
        y: 214,
        w: 80,
        h: 20,
        text: "serve",
        fontSize: 13,
        style: { stroke: "muted", fill: "transparent", strokeWidth: 2, opacity: 1 },
        seed: 29,
        version: 1,
      },
      {
        id: "p10",
        type: "icon",
        assetId: "apacheairflow",
        x: 38,
        y: 300,
        w: 62,
        h: 62,
        style: { stroke: "ink", fill: "none", strokeWidth: 2, opacity: 1 },
        seed: 31,
        version: 1,
      },
      {
        id: "p11",
        type: "text",
        x: 34,
        y: 370,
        w: 100,
        h: 20,
        text: "orchestrates",
        fontSize: 13,
        style: { stroke: "muted", fill: "transparent", strokeWidth: 2, opacity: 1 },
        seed: 37,
        version: 1,
      },
      {
        id: "p12",
        type: "icon",
        assetId: "database",
        x: 360,
        y: 300,
        w: 64,
        h: 64,
        style: { stroke: "ink", fill: "none", strokeWidth: 2, opacity: 1 },
        seed: 41,
        version: 1,
      },
      {
        id: "p13",
        type: "text",
        x: 350,
        y: 372,
        w: 110,
        h: 20,
        text: "warehouse",
        fontSize: 13,
        style: { stroke: "muted", fill: "transparent", strokeWidth: 2, opacity: 1 },
        seed: 43,
        version: 1,
      },
      {
        id: "p14",
        type: "text",
        x: 150,
        y: 322,
        w: 170,
        h: 20,
        text: "batch · hourly",
        fontSize: 13,
        style: { stroke: "muted", fill: "transparent", strokeWidth: 2, opacity: 1 },
        seed: 47,
        version: 1,
      },
    ],
  },
};

const LS_FILES = "cairn.mock.files.v1";
const LS_DRAW = "cairn.mock.drawings.v1";
const LS_CFG = "cairn.mock.config.v1";
const LS_DIRS = "cairn.mock.dirs.v1";
const LS_IMGS = "cairn.mock.images.v1";

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLS(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota */
  }
}

function mockFiles(): Record<string, string> {
  const files = readLS<Record<string, string> | null>(LS_FILES, null);
  if (files) return files;
  writeLS(LS_FILES, SEED);
  return { ...SEED };
}

function mockFolders(): string[] {
  return readLS<string[]>(LS_DIRS, []);
}

function setMockFolders(dirs: string[]) {
  writeLS(LS_DIRS, dirs);
}

function mockDrawings(): Record<string, DrawingDoc> {
  const d = readLS<Record<string, DrawingDoc> | null>(LS_DRAW, null);
  if (d) return d;
  writeLS(LS_DRAW, SEED_DRAWINGS);
  return { ...SEED_DRAWINGS };
}

function join(dir: string, name: string) {
  return dir ? `${dir}/${name}` : name;
}

function ensureMd(name: string) {
  return name.endsWith(".md") ? name : `${name}.md`;
}

function buildTree(map: Record<string, string>, folders: string[] = []): TreeNode[] {
  const root: TreeNode[] = [];
  const dirs = new Map<string, TreeNode>();
  const ensureDir = (path: string): TreeNode[] => {
    if (!path) return root;
    if (dirs.has(path)) return dirs.get(path)!.children!;
    const parts = path.split("/");
    const name = parts[parts.length - 1];
    const parent = ensureDir(parts.slice(0, -1).join("/"));
    const node: TreeNode = { name, path, isDir: true, children: [] };
    parent.push(node);
    dirs.set(path, node);
    return node.children!;
  };
  for (const dir of folders) ensureDir(dir);
  for (const path of Object.keys(map).sort()) {
    const parts = path.split("/");
    const parent = ensureDir(parts.slice(0, -1).join("/"));
    parent.push({ name: parts[parts.length - 1], path, isDir: false });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) =>
      a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1,
    );
    nodes.forEach((n) => n.children && sort(n.children));
  };
  sort(root);
  return root;
}

function mockEntitlements(key?: string | null): EntitlementStatus {
  if (key && key.startsWith("NT-PRO-")) {
    const tail = key.slice(-4);
    return {
      tier: "pro",
      label: "Pro",
      active: true,
      licenseHint: `NT-PRO-••••-${tail}`,
      features: {
        localVault: true,
        diagramBoard: true,
        pngExport: true,
        cloudSync: true,
        versionHistory: true,
        customIconPacks: true,
        pdfExport: true,
      },
    };
  }
  return {
    tier: "free",
    label: "Free · Local",
    active: true,
    licenseHint: null,
    features: {
      localVault: true,
      diagramBoard: true,
      pngExport: true,
      cloudSync: false,
      versionHistory: false,
      customIconPacks: false,
      pdfExport: false,
    },
  };
}

const mock = {
  async getConfig(): Promise<AppConfig> {
    return readLS<AppConfig>(LS_CFG, {
      vault: "~/Note Taker Notes",
      theme: "dark",
      recentVaults: [],
      editorFontSize: 15,
      editorFontFamily: "sans",
      splitRatio: 0.46,
      licenseKey: null,
    });
  },
  async setConfig(patch: Partial<AppConfig>): Promise<void> {
    const prev = await mock.getConfig();
    writeLS(LS_CFG, { ...prev, ...patch });
  },
  async getEntitlements(): Promise<EntitlementStatus> {
    const cfg = await mock.getConfig();
    return mockEntitlements(cfg.licenseKey);
  },
  async activateLicense(key: string): Promise<EntitlementStatus> {
    const clean = key.trim().toUpperCase();
    if (!/^NT-PRO-[A-Z0-9]{4,}-[A-F0-9]{8}$/.test(clean)) {
      throw new Error("Invalid license key format");
    }
    await mock.setConfig({ licenseKey: clean });
    return mockEntitlements(clean);
  },
  async deactivateLicense(): Promise<EntitlementStatus> {
    await mock.setConfig({ licenseKey: null });
    return mockEntitlements(null);
  },
  async pickVault(): Promise<string> {
    return "~/Note Taker Notes";
  },
  async defaultVault(): Promise<string> {
    mockFiles();
    return "~/Note Taker Notes";
  },
  async listTree(): Promise<TreeNode[]> {
    return buildTree(mockFiles(), mockFolders());
  },
  async readNote(path: string): Promise<string> {
    const files = mockFiles();
    if (!(path in files)) throw new Error(`Not found: ${path}`);
    return files[path];
  },
  async writeNote(path: string, content: string): Promise<void> {
    const files = mockFiles();
    files[path] = content;
    writeLS(LS_FILES, files);
  },
  async createNote(dir: string, name: string): Promise<string> {
    const files = mockFiles();
    let path = join(dir, ensureMd(name.trim() || "Untitled"));
    let i = 2;
    while (path in files) {
      path = join(dir, ensureMd(`${name.trim()} ${i++}`));
    }
    files[path] = "";
    writeLS(LS_FILES, files);
    return path;
  },
  async createFolder(dir: string, name: string): Promise<string> {
    const clean = name.trim() || "Untitled";
    const path = join(dir, clean);
    setMockFolders([...new Set([...mockFolders(), path])]);
    return path;
  },
  async renameEntry(path: string, newName: string): Promise<string> {
    const files = mockFiles();
    const isFile = !path.endsWith("/.keep") && path.includes(".") && path.endsWith(".md");
    const parent = path.split("/").slice(0, -1).join("/");
    const newPath = join(parent, isFile ? ensureMd(newName) : newName);
    const drawings = mockDrawings();
    if (isFile) {
      files[newPath] = files[path];
      delete files[path];
      if (drawings[path]) {
        drawings[newPath] = drawings[path];
        delete drawings[path];
      }
    } else {
      for (const k of Object.keys(files)) {
        if (k.startsWith(`${path}/`)) {
          const nextK = `${newPath}/${k.slice(path.length + 1)}`;
          files[nextK] = files[k];
          delete files[k];
          if (drawings[k]) {
            drawings[nextK] = drawings[k];
            delete drawings[k];
          }
        }
      }
      setMockFolders(
        mockFolders().map((d) =>
          d === path || d.startsWith(`${path}/`) ? newPath + d.slice(path.length) : d,
        ),
      );
    }
    writeLS(LS_FILES, files);
    writeLS(LS_DRAW, drawings);
    return newPath;
  },
  async deleteEntry(path: string): Promise<void> {
    const files = mockFiles();
    const drawings = mockDrawings();
    if (path in files) delete files[path];
    if (path in drawings) delete drawings[path];
    for (const k of Object.keys(files)) {
      if (k.startsWith(`${path}/`)) {
        delete files[k];
        delete drawings[k];
      }
    }
    setMockFolders(
      mockFolders().filter((d) => d !== path && !d.startsWith(`${path}/`)),
    );
    writeLS(LS_FILES, files);
    writeLS(LS_DRAW, drawings);
  },
  async search(query: string): Promise<SearchHit[]> {
    const q = query.toLowerCase().trim();
    const files = mockFiles();
    const hits: SearchHit[] = [];
    for (const [path, content] of Object.entries(files)) {
      if (!path.endsWith(".md")) continue;
      const title = path.split("/").pop()!.replace(/\.md$/, "");
      const lower = content.toLowerCase();
      let score = 0;
      if (!q) score = 1;
      else if (title.toLowerCase().includes(q)) score = 100 - title.length;
      else if (lower.includes(q)) {
        const idx = lower.indexOf(q);
        score = 40 + Math.max(0, 20 - idx / 50);
        let start = Math.max(0, idx - 55);
        while (start > 0 && !/\s/.test(content[start - 1])) start--;
        const snippet = content
          .slice(start, idx + q.length + 75)
          .replace(/\n+/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        hits.push({
          path,
          title,
          snippet: (start > 0 ? "…" : "") + snippet,
          score,
        });
        continue;
      }
      if (score > 0) {
        const plain = content.replace(/^#+\s*/gm, "").replace(/\n+/g, " ").trim();
        hits.push({ path, title, snippet: plain.slice(0, 110), score });
      }
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, 30);
  },
  async loadDrawing(notePath: string): Promise<DrawingDoc | null> {
    return mockDrawings()[notePath] ?? null;
  },
  async saveDrawing(notePath: string, doc: DrawingDoc): Promise<void> {
    const d = mockDrawings();
    d[notePath] = doc;
    writeLS(LS_DRAW, d);
  },
  async saveImage(bytes: Uint8Array, ext: string): Promise<string> {
    const cleanExt = ext.replace(/^\./, "").toLowerCase() || "png";
    const mime =
      cleanExt === "jpg" || cleanExt === "jpeg"
        ? "image/jpeg"
        : cleanExt === "webp"
          ? "image/webp"
          : cleanExt === "gif"
            ? "image/gif"
            : "image/png";
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    const dataUrl = `data:${mime};base64,${btoa(binary)}`;
    const rel = `.notetaker/assets/img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${cleanExt}`;
    const imgs = readLS<Record<string, string>>(LS_IMGS, {});
    imgs[rel] = dataUrl;
    writeLS(LS_IMGS, imgs);
    return rel;
  },
  async readImage(path: string): Promise<string> {
    const imgs = readLS<Record<string, string>>(LS_IMGS, {});
    if (imgs[path]) return imgs[path];
    throw new Error(`Image not found: ${path}`);
  },
  async savePng(name: string, bytes: Uint8Array): Promise<string | null> {
    const blob = new Blob([bytes as unknown as BlobPart], { type: "image/png" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return name;
  },
  async countWords(): Promise<{ notes: number; words: number }> {
    const files = mockFiles();
    let words = 0;
    let notes = 0;
    for (const [path, content] of Object.entries(files)) {
      if (!path.endsWith(".md")) continue;
      notes++;
      words += content.split(/\s+/).filter(Boolean).length;
    }
    return { notes, words };
  },
};

export const mockApi = mock;

export function resetMockVault() {
  localStorage.removeItem(LS_FILES);
  localStorage.removeItem(LS_DRAW);
  localStorage.removeItem(LS_CFG);
}
