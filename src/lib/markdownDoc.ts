import type { Editor } from "@tiptap/react";
import { Node as TiptapNode } from "@tiptap/react";
import { DOMParser as PMDOMParser, type Node as PMNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import MarkdownIt from "markdown-it";

/*
 * Notes are often written by other apps and hold Markdown this editor cannot
 * represent. To never damage them:
 *   - every top-level block remembers its exact source, and saving re-emits
 *     that source for blocks that were not edited;
 *   - blocks with no rich equivalent (tables, front matter, HTML, footnotes…)
 *     are shown as editable source and saved verbatim.
 */

const RAW = "rawBlock";

export const RawBlock = TiptapNode.create({
  name: RAW,
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  parseHTML() {
    return [{ tag: "pre[data-raw]", preserveWhitespace: "full" as const, priority: 100 }];
  },
  renderHTML() {
    return ["pre", { "data-raw": "", class: "raw-block" }, 0];
  },
  addStorage() {
    return {
      markdown: {
        serialize(
          state: { text: (t: string, esc: boolean) => void; closeBlock: (n: PMNode) => void },
          node: PMNode,
        ) {
          state.text(node.textContent, false);
          state.closeBlock(node);
        },
      },
    };
  },
});

export interface SourceBlock {
  source: string;
  raw: boolean;
}

const splitter = new MarkdownIt({ html: true });
const LINE = /[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g;
const FRONT_MATTER = /^---[ \t]*\r?\n(?:[^\r\n]*\r?\n)*?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/;
const TASK = /^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]/;
const BULLET = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;

function needsRaw(source: string, types: Set<string>): boolean {
  if (types.has("table_open") || types.has("html_block")) return true;
  if (/^\s*(\[\^[^\]]+\]:|\$\$)/.test(source)) return true;
  if (types.has("bullet_list_open") || types.has("ordered_list_open")) {
    // Lists mixing checkboxes with plain or numbered items have no rich form.
    const items = source.split(/\r\n|\r|\n/).filter((l) => BULLET.test(l));
    const tasks = items.filter((l) => TASK.test(l)).length;
    const boxes = items.filter((l) => /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\]/.test(l)).length;
    if (boxes && tasks !== items.length) return true;
  }
  return false;
}

/** Split Markdown into top-level blocks whose sources join back to the input. */
export function splitBlocks(text: string): { blocks: SourceBlock[]; references: unknown } {
  const blocks: SourceBlock[] = [];
  const front = FRONT_MATTER.exec(text)?.[0] ?? "";
  if (front) blocks.push({ source: front, raw: true });
  const body = text.slice(front.length);
  const lines = body.match(LINE) ?? [];
  const env: { references?: unknown } = {};
  const tokens = splitter.parse(body, env);

  const spans: { start: number; end: number; types: Set<string> }[] = [];
  for (const token of tokens) {
    if (token.level === 0 && token.nesting >= 0 && token.map) {
      spans.push({ start: token.map[0], end: token.map[1], types: new Set([token.type]) });
    } else {
      spans[spans.length - 1]?.types.add(token.type);
    }
  }

  let lead = "";
  const gap = (from: number, to: number) => {
    // Lines no block claims are blank, or link definitions worth keeping.
    let at = from;
    while (at < to && !lines[at].trim()) at++;
    const blank = lines.slice(from, at).join("");
    const last = blocks[blocks.length - 1];
    if (last) last.source += blank;
    else lead += blank;
    if (at < to) {
      blocks.push({ source: lead + lines.slice(at, to).join(""), raw: true });
      lead = "";
    }
  };

  let at = 0;
  for (const span of spans) {
    gap(at, span.start);
    const source = lines.slice(span.start, span.end).join("");
    blocks.push({ source: lead + source, raw: needsRaw(source, span.types) });
    lead = "";
    at = span.end;
  }
  gap(at, lines.length);
  if (lead) blocks.push({ source: lead, raw: true });
  return { blocks, references: env.references };
}

const CODE = /(^[ \t>]*(`{3,}|~{3,})[\s\S]*?^[ \t>]*\2[^\n]*$|`[^`\n]+`)/gm;

/** Undo escaping that would break wiki links, footnotes, callouts and HTML. */
export function tidyMarkdown(md: string): string {
  const tidy = (text: string) =>
    text
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\\\[\\\[([^\n]*?)\\\]\\\]/g, (_, inner: string) => `[[${inner.replace(/\\(.)/g, "$1")}]]`)
      .replace(/\\\[([\^!][^\]\n\\]*)\\\]/g, "[$1]");
  let out = "";
  let from = 0;
  for (const match of md.matchAll(CODE)) {
    out += tidy(md.slice(from, match.index)) + match[0];
    from = match.index + match[0].length;
  }
  return out + tidy(md.slice(from));
}

const trimEnd = (text: string) => text.replace(/(?:[ \t]*(?:\r\n|\r|\n))+$/, "");

interface MarkdownStorage {
  parser: {
    md: MarkdownIt;
    parse: (md: string) => string;
    normalizeDOM: (el: HTMLElement, opts: { content: string }) => HTMLElement;
  };
  serializer: { serialize: (doc: PMNode) => string };
}
const storageOf = (editor: Editor) =>
  (editor.storage as unknown as { markdown: MarkdownStorage }).markdown;

interface LoadedBlock {
  source: string;
  index: number;
  nodes: PMNode[];
}

/** One note loaded in the editor, able to save itself without collateral edits. */
export class NoteDocument {
  private byFirstNode = new Map<PMNode, LoadedBlock>();
  private rendered = new WeakMap<PMNode, string>();
  private count = 0;

  private constructor(
    private editor: Editor,
    readonly source: string,
    private bom: string,
  ) {}

  static load(editor: Editor, source: string): NoteDocument {
    const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
    const note = new NoteDocument(editor, source, bom);
    const { schema } = editor;
    const { parser } = storageOf(editor);
    const { blocks, references } = splitBlocks(source.slice(bom.length));
    const domParser = PMDOMParser.fromSchema(schema);
    const raw = (text: string) =>
      schema.nodes[RAW].create(null, text ? schema.text(text.replace(/\r\n?/g, "\n")) : null);

    const nodes: PMNode[] = [];
    blocks.forEach((block, index) => {
      if (!block.source.trim()) return;
      let parsed: PMNode[] = [];
      if (!block.raw) {
        try {
          parsed = parseRich(block.source);
        } catch {
          parsed = [];
        }
      }
      if (!parsed.length) parsed = [raw(trimEnd(block.source))];
      note.byFirstNode.set(parsed[0], { source: block.source, index, nodes: parsed });
      nodes.push(...parsed);
    });
    note.count = blocks.length;

    function parseRich(text: string): PMNode[] {
      const el = document.createElement("div");
      el.innerHTML = parser.md.render(text, { references });
      markTasks(el);
      parser.normalizeDOM(el, { content: text });
      const out: PMNode[] = [];
      domParser.parse(el).forEach((n) => void out.push(n));
      out.forEach((n) => n.check());
      return out;
    }

    const doc = schema.topNodeType.create(
      null,
      nodes.length ? nodes : schema.nodes.paragraph.create(),
    );
    // A fresh state also resets undo, so ⌘Z can never pull in another note.
    editor.view.updateState(EditorState.create({ doc, plugins: editor.state.plugins }));
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
    return note;
  }

  toMarkdown(): string {
    const children: PMNode[] = [];
    this.editor.state.doc.forEach((n) => void children.push(n));
    let out = "";
    let lastIndex = -2; // index of the previous block if it was emitted untouched
    let edited = false;
    let seen = 0;

    const separate = () => {
      if (out) out = `${trimEnd(out)}\n\n`;
    };
    for (let i = 0; i < children.length; ) {
      const block = this.byFirstNode.get(children[i]);
      if (block && block.nodes.every((n, k) => children[i + k] === n)) {
        if (block.index !== lastIndex + 1 && out) separate();
        out += block.source;
        lastIndex = block.index;
        seen++;
        i += block.nodes.length;
        continue;
      }
      const text = this.render(children[i]);
      i++;
      if (!text.trim()) continue; // the editor's own empty trailing paragraph
      separate();
      out += text;
      lastIndex = -2;
      edited = true;
    }
    if (!edited && seen === this.byFirstNode.size && (seen > 0 || !this.source.trim())) {
      return this.source;
    }
    if (lastIndex !== this.count - 1) {
      out = trimEnd(out) + (/[\r\n]$/.test(this.source) ? "\n" : "");
    }
    return this.bom + out;
  }

  private render(node: PMNode): string {
    const cached = this.rendered.get(node);
    if (cached !== undefined) return cached;
    let text: string;
    if (node.type.name === RAW) {
      text = node.textContent;
    } else {
      const doc = this.editor.schema.topNodeType.create(null, node);
      text = trimEnd(storageOf(this.editor).serializer.serialize(doc));
      if (node.type.name !== "codeBlock") text = tidyMarkdown(text);
    }
    this.rendered.set(node, text);
    return text;
  }
}

/** Turn rendered checkbox items into the markup the task list nodes expect. */
function markTasks(root: HTMLElement) {
  root.querySelectorAll("ul").forEach((ul) => {
    const items = [...ul.children] as HTMLElement[];
    const boxes = items.map((li) =>
      li.querySelector<HTMLInputElement>(
        ":scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]",
      ),
    );
    if (!boxes.length || boxes.some((b) => !b)) return;
    ul.setAttribute("data-type", "taskList");
    items.forEach((li, i) => {
      const box = boxes[i]!;
      li.setAttribute("data-type", "taskItem");
      li.setAttribute("data-checked", String(box.hasAttribute("checked")));
      const text = box.nextSibling;
      if (text?.nodeType === Node.TEXT_NODE) {
        text.textContent = (text.textContent ?? "").replace(/^\s+/, "");
      }
      box.remove();
    });
  });
}
