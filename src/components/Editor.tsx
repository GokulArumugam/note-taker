import { useEffect, useMemo, useRef, useState } from "react";
import {
  EditorContent,
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Markdown } from "tiptap-markdown";
import scala from "highlight.js/lib/languages/scala";
import { common, createLowlight } from "lowlight";
import {
  Bold,
  Check,
  Code2,
  Copy,
  Ellipsis,
  ExternalLink,
  Heading1,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Pencil,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { registerEditorSerializer, useNoteStore } from "../lib/store";
import { dirOf, titleOf } from "../lib/format";
import { api } from "../lib/api";
import { NoteDocument, RawBlock } from "../lib/markdownDoc";
import { ContextMenu } from "./ContextMenu";

const lowlight = createLowlight({ ...common, scala });

const LANGUAGES = [
  "plaintext",
  "rust",
  "python",
  "sql",
  "javascript",
  "typescript",
  "java",
  "scala",
  "go",
  "bash",
  "json",
  "yaml",
  "c",
  "cpp",
  "ruby",
  "php",
  "html",
  "css",
  "markdown",
];

function CodeBlockView({ node, updateAttributes }: NodeViewProps) {
  const language = (node.attrs.language as string) || "plaintext";
  const [copied, setCopied] = useState(false);

  const copyCode = () => {
    void navigator.clipboard.writeText(node.textContent);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <NodeViewWrapper className="code-block-node">
      <div className="code-block-head" contentEditable={false}>
        <select
          className="code-lang"
          value={language}
          onChange={(e) => updateAttributes({ language: e.target.value })}
          aria-label="Code language"
        >
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="code-copy-btn"
          onClick={copyCode}
          title="Copy code"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="code-pre">
        <NodeViewContent className={`code-body hljs language-${language}`} />
      </pre>
    </NodeViewWrapper>
  );
}

/** Checklists keep their compact form instead of gaining blank lines on save. */
const TightTaskList = TaskList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      tight: {
        default: true,
        parseHTML: (el) => !el.querySelector("p"),
        renderHTML: () => ({}),
      },
    };
  },
});

const CodeBlockWithView = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
});

const imageUrlCache = new Map<string, string>();

function NoteImageView({ node, selected, updateAttributes }: NodeViewProps) {
  const rawSrc = (node.attrs.src as string) || "";
  const alt = (node.attrs.alt as string) || "image";
  const customWidth = node.attrs.width as number | null | undefined;
  const vault = useNoteStore((s) => s.vault);
  // Links are relative to the note's folder, so the cache is per folder.
  const notePath = useRef(useNoteStore.getState().activePath ?? "").current;
  const cacheKey = `${vault ?? ""}::${dirOf(notePath)}::${rawSrc}`;
  const [failed, setFailed] = useState(false);
  const [resolved, setResolved] = useState<string>(() => {
    if (!rawSrc) return "";
    if (/^(data:|https?:|blob:)/i.test(rawSrc)) return rawSrc;
    return imageUrlCache.get(cacheKey) ?? "";
  });
  const [resizingWidth, setResizingWidth] = useState<number | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (!rawSrc) {
      setResolved("");
      return;
    }
    if (/^(data:|https?:|blob:)/i.test(rawSrc)) {
      setResolved(rawSrc);
      return;
    }
    const cached = imageUrlCache.get(cacheKey);
    if (cached) {
      setResolved(cached);
      return;
    }
    if (!vault) return;
    let cancelled = false;
    void api
      .readImage(vault, notePath, rawSrc)
      .then((url) => {
        imageUrlCache.set(cacheKey, url);
        if (!cancelled) setResolved(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [rawSrc, vault, notePath, cacheKey]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = imgRef.current?.getBoundingClientRect().width ?? 480;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(80, Math.round(startWidth + (ev.clientX - startX)));
      setResizingWidth(next);
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const next = Math.max(80, Math.round(startWidth + (ev.clientX - startX)));
      setResizingWidth(null);
      updateAttributes({ width: next });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const displayWidth = resizingWidth ?? customWidth;

  return (
    <NodeViewWrapper
      className={`note-image-node${selected ? " selected" : ""}`}
      contentEditable={false}
    >
      <div
        className="note-image-frame"
        style={displayWidth ? { width: `${displayWidth}px`, maxWidth: "100%" } : undefined}
      >
        {resolved ? (
          <img ref={imgRef} src={resolved} alt={alt} draggable={false} />
        ) : (
          <div className="note-image-placeholder">
            {failed ? `Image not found: ${rawSrc}` : "Loading image…"}
          </div>
        )}
        <button
          type="button"
          className="note-image-resize"
          onPointerDown={startResize}
          title="Drag to resize"
          aria-label="Resize image"
        />
      </div>
    </NodeViewWrapper>
  );
}

const NoteImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => {
          const w = el.getAttribute("width");
          return w ? parseInt(w, 10) || null : null;
        },
        renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {}),
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(NoteImageView);
  },
});

const scrollMemory = new Map<string, number>();
let cachedVault = "";

function safeUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  let url = value;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
  if (!/^(https?:|mailto:)/i.test(url)) return null;
  return url;
}

function extFromMime(mime: string, name?: string): string {
  if (name && /\.(png|jpe?g|webp|gif|svg)$/i.test(name)) {
    return name.split(".").pop()!.toLowerCase();
  }
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("svg")) return "svg";
  return "png";
}

export function Editor() {
  const activePath = useNoteStore((s) => s.activePath);
  const phase = useNoteStore((s) => (s.activePath ? s.phases[s.activePath] : undefined));
  const dirty = useNoteStore((s) => {
    const t = s.tabs.find((x) => x.path === s.activePath);
    return !!(t?.dirty || t?.drawingDirty);
  });
  const globalFontSize = useNoteStore((s) => s.editorFontSize);
  const editorFontFamily = useNoteStore((s) => s.editorFontFamily);
  const setEditorFontSize = useNoteStore((s) => s.setEditorFontSize);
  const setRenaming = useNoteStore((s) => s.setRenaming);
  const requestDelete = useNoteStore((s) => s.requestDelete);
  const setPalette = useNoteStore((s) => s.setPalette);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<string | null>(null);
  const suppressRef = useRef(false);
  const syncTimerRef = useRef<number | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const linkInputRef = useRef<HTMLInputElement>(null);

  const dirs = useMemo(
    () => (activePath ? activePath.split("/").slice(0, -1) : []),
    [activePath],
  );

  const rev = useNoteStore((s) => s.tabs.find((t) => t.path === s.activePath)?.rev ?? 0);
  const revRef = useRef(0);
  const docRef = useRef<NoteDocument | null>(null);

  const insertImageFile = async (
    ed: NonNullable<ReturnType<typeof useEditor>>,
    file: File | Blob,
    name?: string,
  ) => {
    const vault = useNoteStore.getState().vault;
    if (!vault) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const ext = extFromMime(file.type || "image/png", name);
      const relPath = await api.saveImage(vault, bytes, ext);
      ed.chain()
        .focus()
        .setImage({ src: relPath, alt: name?.replace(/\.[^.]+$/, "") || "image" })
        .run();
    } catch (err) {
      useNoteStore.getState().pushToast(`Could not paste image: ${String(err)}`, "warn");
    }
  };

  const editor = useEditor({
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
        },
      }),
      Placeholder.configure({
        placeholder: "Start writing…",
      }),
      CodeBlockWithView.configure({
        lowlight,
        defaultLanguage: "plaintext",
        enableTabIndentation: true,
        tabSize: 2,
      }),
      RawBlock,
      TightTaskList,
      TaskItem.configure({ nested: true }),
      NoteImage.configure({
        allowBase64: true,
        inline: false,
      }),
      Markdown.configure({
        html: false,
        tightLists: true,
        bulletListMarker: "-",
        linkify: true,
        breaks: false,
        transformPastedText: true,
      }),
    ],
    content: "",
    editorProps: {
      attributes: {
        class: "tiptap-surface",
        spellcheck: "false",
        autocorrect: "off",
        autocapitalize: "off",
      },
      handlePaste: (_view, event) => {
        const items = event.clipboardData?.items;
        if (!items || !editor) return false;
        const images: File[] = [];
        for (const item of Array.from(items)) {
          if (item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) images.push(file);
          }
        }
        if (!images.length) return false;
        event.preventDefault();
        for (const file of images) {
          void insertImageFile(editor, file, file.name);
        }
        return true;
      },
      handleDrop: (_view, event) => {
        const files = event.dataTransfer?.files;
        if (!files?.length || !editor) return false;
        const images = Array.from(files).filter((f) => f.type.startsWith("image/"));
        if (!images.length) return false;
        event.preventDefault();
        for (const file of images) {
          void insertImageFile(editor, file, file.name);
        }
        return true;
      },
    },
    onUpdate: () => {
      if (suppressRef.current) return;
      const path = pathRef.current;
      if (!path) return;
      useNoteStore.getState().markDirty(path);
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(() => {
        if (pathRef.current !== path) return;
        try {
          const md = docRef.current?.toMarkdown();
          if (md !== undefined) useNoteStore.getState().updateContent(path, md);
        } catch {
          /* ignore serialization hiccup while editing */
        }
      }, 160);
    },
  });

  const tstate = useEditorState({
    editor,
    selector: ({ editor: ed }) =>
      ed
        ? {
            h1: ed.isActive("heading", { level: 1 }),
            h2: ed.isActive("heading", { level: 2 }),
            bold: ed.isActive("bold"),
            italic: ed.isActive("italic"),
            bullet: ed.isActive("bulletList"),
            ordered: ed.isActive("orderedList"),
            link: ed.isActive("link"),
            code: ed.isActive("codeBlock"),
            canUndo: ed.can().undo(),
            canRedo: ed.can().redo(),
          }
        : null,
  });

  const flushEditor = () => {
    window.clearTimeout(syncTimerRef.current);
    const path = pathRef.current;
    if (!editor || !path) return;
    try {
      const md = docRef.current?.toMarkdown();
      const current = useNoteStore.getState().tabs.find((t) => t.path === path);
      if (md !== undefined && current && current.content !== md) {
        useNoteStore.getState().updateContent(path, md);
      }
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!editor) return;
    registerEditorSerializer(() => {
      const path = pathRef.current;
      if (!path || !docRef.current) return null;
      try {
        return { path, markdown: docRef.current.toMarkdown() };
      } catch {
        return null;
      }
    });
    return () => {
      registerEditorSerializer(null);
    };
  }, [editor]);

  useEffect(() => {
    const vault = useNoteStore.getState().vault ?? "";
    if (vault !== cachedVault) {
      scrollMemory.clear();
      cachedVault = vault;
    }
    if (!editor) return;
    const reloaded = pathRef.current === activePath;
    if (reloaded && revRef.current === rev) return;
    if (reloaded) window.clearTimeout(syncTimerRef.current);
    else if (pathRef.current) flushEditor();
    pathRef.current = activePath;
    revRef.current = rev;
    docRef.current = null;
    if (!activePath) return;
    const tab = useNoteStore.getState().tabs.find((t) => t.path === activePath);
    suppressRef.current = true;
    docRef.current = NoteDocument.load(editor, tab?.content ?? "");
    suppressRef.current = false;
    const top = scrollMemory.get(activePath) ?? 0;
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = top;
      if (
        document.activeElement === document.body &&
        !useNoteStore.getState().renaming
      ) {
        editor.commands.focus("start");
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, editor, rev]);

  useEffect(() => {
    return () => {
      flushEditor();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useEffect(() => {
    const onFlush = () => flushEditor();
    window.addEventListener("notetaker:flush-editor", onFlush);
    window.addEventListener("blur", onFlush);
    return () => {
      window.removeEventListener("notetaker:flush-editor", onFlush);
      window.removeEventListener("blur", onFlush);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const onClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest("a");
      if (!target) return;
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault();
        const href = target.getAttribute("href") ?? "";
        if (/^(https?:|mailto:)/i.test(href)) void api.openExternal(href);
      }
    };
    dom.addEventListener("click", onClick);
    return () => dom.removeEventListener("click", onClick);
  }, [editor]);

  useEffect(() => {
    if (!linkOpen) return;
    const t = window.setTimeout(() => {
      linkInputRef.current?.focus();
      linkInputRef.current?.select();
    }, 30);
    const onDown = (e: PointerEvent) => {
      const el = linkInputRef.current;
      if (el && !el.closest(".link-popover")?.contains(e.target as Node)) {
        setLinkOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [linkOpen]);

  if (!activePath || !editor) return null;

  const applyLink = () => {
    if (!editor) return;
    const url = safeUrl(linkUrl);
    if (!url) {
      useNoteStore.getState().pushToast("Enter a web address", "warn");
      return;
    }
    if (editor.state.selection.empty && !editor.isActive("link")) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: linkUrl.trim() || url,
          marks: [{ type: "link", attrs: { href: url } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    }
    setLinkOpen(false);
  };

  const openLink = () => {
    setLinkUrl((editor?.getAttributes("link").href as string) ?? "");
    setLinkOpen(true);
  };

  const removeLink = () => {
    editor?.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkOpen(false);
  };

  return (
    <div className="editor-pane">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={(e) => {
          const files = e.target.files;
          if (files?.length && editor) {
            for (const file of Array.from(files)) {
              void insertImageFile(editor, file, file.name);
            }
          }
          e.target.value = "";
        }}
      />

      <div className="format-bar">
        <button
          className={`fmt-btn${tstate?.h1 ? " active" : ""}`}
          title="Heading 1"
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
        >
          <Heading1 size={14} strokeWidth={2} />
        </button>
        <button
          className={`fmt-btn${tstate?.h2 ? " active" : ""}`}
          title="Heading 2"
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          <Heading2 size={14} strokeWidth={2} />
        </button>
        <span className="fmt-sep" />
        <button
          className={`fmt-btn${tstate?.bold ? " active" : ""}`}
          title="Bold  ⌘B"
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <Bold size={13.5} strokeWidth={2.2} />
        </button>
        <button
          className={`fmt-btn${tstate?.italic ? " active" : ""}`}
          title="Italic  ⌘I"
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic size={13.5} strokeWidth={2.2} />
        </button>
        <span className="fmt-sep" />
        <button
          className={`fmt-btn${tstate?.bullet ? " active" : ""}`}
          title="Bullet list"
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List size={14} strokeWidth={2} />
        </button>
        <button
          className={`fmt-btn${tstate?.ordered ? " active" : ""}`}
          title="Numbered list"
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={14} strokeWidth={2} />
        </button>
        <span className="fmt-sep" />
        <button
          className={`fmt-btn${tstate?.link ? " active" : ""}`}
          title="Insert link"
          onClick={openLink}
        >
          <Link2 size={14} strokeWidth={2} />
        </button>
        <button
          className="fmt-btn"
          title="Insert image (or paste ⌘V)"
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus size={14} strokeWidth={2} />
        </button>
        <button
          className={`fmt-btn wide${tstate?.code ? " active" : ""}`}
          title="Add code block"
          onClick={() => {
            const ok = editor
              .chain()
              .focus()
              .toggleCodeBlock({ language: "plaintext" })
              .run();
            if (!ok) {
              editor
                .chain()
                .focus()
                .clearNodes()
                .toggleCodeBlock({ language: "plaintext" })
                .run();
            }
          }}
        >
          <Code2 size={13.5} strokeWidth={2} />
          <span>Code</span>
        </button>
        <span className="fmt-sep undo-sep" />
        <button
          className="fmt-btn undo-btn"
          title="Undo  ⌘Z"
          disabled={!tstate?.canUndo}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 size={13.5} strokeWidth={2} />
        </button>
        <button
          className="fmt-btn redo-btn"
          title="Redo  ⌘⇧Z"
          disabled={!tstate?.canRedo}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 size={13.5} strokeWidth={2} />
        </button>

        <span className="format-spacer" />

        {(phase || dirty) && (
          <span
            className={`save-chip ${phase === "error" ? "error" : dirty ? "saving" : phase}`}
          >
            {phase === "error" ? (
              <>Save failed</>
            ) : dirty ? (
              <>
                <span className="save-dot" /> Saving
              </>
            ) : (
              <>
                <Check size={10} /> Saved
              </>
            )}
          </span>
        )}

        <div className="font-size">
          <button
            className="font-size-btn"
            title="Smaller note text"
            onClick={() => setEditorFontSize(globalFontSize - 1)}
            disabled={globalFontSize <= 12}
          >
            <Minus size={11} />
          </button>
          <span className="font-size-value">{globalFontSize}</span>
          <button
            className="font-size-btn"
            title="Larger note text"
            onClick={() => setEditorFontSize(globalFontSize + 1)}
            disabled={globalFontSize >= 24}
          >
            <Plus size={11} />
          </button>
        </div>

        <button
          className="icon-btn"
          title="Note actions"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 176, y: r.bottom + 5 });
          }}
        >
          <Ellipsis size={14} />
        </button>
      </div>

      {linkOpen && (
        <div className="link-popover">
          <div className="link-popover-title">Link URL</div>
          <div className="link-popover-row">
            <input
              ref={linkInputRef}
              value={linkUrl}
              placeholder="https://…"
              spellCheck={false}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setLinkOpen(false);
                }
              }}
            />
            <button className="btn small primary" onClick={applyLink}>
              Apply
            </button>
            <button
              className="icon-btn"
              title="Close"
              onClick={() => setLinkOpen(false)}
            >
              <X size={13} />
            </button>
          </div>
          {tstate?.link && (
            <button className="link-remove" onClick={removeLink}>
              Remove link
            </button>
          )}
        </div>
      )}

      <div
        className="editor-scroll"
        ref={scrollRef}
        onScroll={() => {
          if (pathRef.current && scrollRef.current) {
            scrollMemory.set(pathRef.current, scrollRef.current.scrollTop);
          }
        }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) editor.commands.focus("end");
        }}
      >
        <div
          className={`tiptap-wrap${editorFontFamily === "mono" ? " font-mono" : ""}`}
          style={{ "--note-size": `${globalFontSize}px` } as React.CSSProperties}
        >
          <div className="doc-breadcrumb">
            {dirs.length > 0 ? (
              dirs.map((d, i) => (
                <span key={i} style={{ display: "contents" }}>
                  <span className="crumb">{d}</span>
                  <span className="crumb-sep">/</span>
                </span>
              ))
            ) : (
              <>
                <span className="crumb">Vault</span>
                <span className="crumb-sep">/</span>
              </>
            )}
            <span className="crumb current">{titleOf(activePath)}</span>
          </div>
          <EditorContent editor={editor} />
        </div>
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={[
            { label: "Rename note", icon: Pencil, onClick: () => setRenaming(activePath) },
            {
              label: "Reveal in Finder",
              icon: ExternalLink,
              onClick: () => void useNoteStore.getState().reveal(activePath),
            },
            {
              label: "Quick open",
              shortcut: "⌘K",
              onClick: () => setPalette(true),
              separator: true,
            },
            {
              label: "Move to trash",
              icon: Trash2,
              danger: true,
              separator: true,
              onClick: () => requestDelete(activePath),
            },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
