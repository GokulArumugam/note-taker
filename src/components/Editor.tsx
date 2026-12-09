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
import CodeBlock from "@tiptap/extension-code-block";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "tiptap-markdown";
import {
  Bold,
  Check,
  Code2,
  Ellipsis,
  ExternalLink,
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
import { useCairn } from "../lib/store";
import { titleOf } from "../lib/format";
import { api } from "../lib/api";
import { ContextMenu } from "./ContextMenu";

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
      </div>
      <NodeViewContent className="code-body" />
    </NodeViewWrapper>
  );
}

const CodeBlockWithView = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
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

export function Editor() {
  const activePath = useCairn((s) => s.activePath);
  const phase = useCairn((s) => (s.activePath ? s.phases[s.activePath] : undefined));
  const dirty = useCairn((s) => {
    const t = s.tabs.find((x) => x.path === s.activePath);
    return !!(t?.dirty || t?.drawingDirty);
  });
  const globalFontSize = useCairn((s) => s.editorFontSize);
  const setEditorFontSize = useCairn((s) => s.setEditorFontSize);
  const setRenaming = useCairn((s) => s.setRenaming);
  const requestDelete = useCairn((s) => s.requestDelete);
  const setPalette = useCairn((s) => s.setPalette);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<string | null>(null);
  const suppressRef = useRef(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const linkInputRef = useRef<HTMLInputElement>(null);

  const dirs = useMemo(
    () => (activePath ? activePath.split("/").slice(0, -1) : []),
    [activePath],
  );

  const initial = useCairn.getState().tabs.find((t) => t.path === activePath);

  const editor = useEditor({
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
        },
      }),
      Placeholder.configure({
        placeholder: "Start typing. Use the toolbar for bold, lists, links and code.",
      }),
      CodeBlockWithView.configure({
        defaultLanguage: "plaintext",
        enableTabIndentation: true,
        tabSize: 2,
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
    content: initial?.content ?? "",
    editorProps: {
      attributes: {
        class: "tiptap-surface",
        spellcheck: "false",
        autocorrect: "off",
        autocapitalize: "off",
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (suppressRef.current) return;
      const path = pathRef.current;
      if (!path) return;
      try {
        const md = (ed.storage as unknown as {
          markdown: { getMarkdown: () => string };
        }).markdown.getMarkdown();
        useCairn.getState().updateContent(path, md);
      } catch {
        /* keep typing even if serialization hiccups */
      }
    },
  });

  const tstate = useEditorState({
    editor,
    selector: ({ editor: ed }) =>
      ed
        ? {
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
    const ed = editor;
    const path = pathRef.current;
    if (!ed || !path) return;
    try {
      const md = (ed.storage as unknown as {
        markdown: { getMarkdown: () => string };
      }).markdown.getMarkdown();
      const current = useCairn.getState().tabs.find((t) => t.path === path);
      if (current && current.content !== md) {
        useCairn.getState().updateContent(path, md);
      }
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    const vault = useCairn.getState().vault ?? "";
    if (vault !== cachedVault) {
      scrollMemory.clear();
      cachedVault = vault;
    }
    if (!editor) return;
    if (pathRef.current === activePath) return;
    if (pathRef.current) flushEditor();
    pathRef.current = activePath;
    if (!activePath) return;
    const tab = useCairn.getState().tabs.find((t) => t.path === activePath);
    suppressRef.current = true;
    editor.commands.setContent(tab?.content ?? "", { emitUpdate: false });
    suppressRef.current = false;
    const top = scrollMemory.get(activePath) ?? 0;
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = top;
      if (
        document.activeElement === document.body &&
        !useCairn.getState().renaming
      ) {
        editor.commands.focus("start");
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, editor]);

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
      useCairn.getState().pushToast("Enter a web address", "warn");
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
      <div className="editor-head">
        <div className="breadcrumb">
          {dirs.length > 0 ? (
            dirs.map((d, i) => (
              <span key={i} style={{ display: "contents" }}>
                <span className="crumb">{d}</span>
                <span className="crumb-sep">/</span>
              </span>
            ))
          ) : (
            <>
              <span className="crumb">vault</span>
              <span className="crumb-sep">/</span>
            </>
          )}
          <span className="crumb current">{titleOf(activePath)}</span>
        </div>
        <div className="editor-head-actions">
          {(phase || dirty) && (
            <span className={`save-chip ${phase === "error" ? "error" : dirty ? "saving" : phase}`}>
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
          <button
            className="icon-btn"
            title="Note actions"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.right - 176, y: r.bottom + 5 });
            }}
          >
            <Ellipsis size={13} />
          </button>
        </div>
      </div>

      <div className="format-bar">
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
          <span>Code block</span>
        </button>
        <span className="fmt-sep" />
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
        <div className="font-size">
          <button
            className="font-size-btn"
            title="Smaller note text"
            onClick={() => setEditorFontSize(globalFontSize - 1)}
            disabled={globalFontSize <= 12}
          >
            <Minus size={11} />
            <span>A</span>
          </button>
          <span className="font-size-value">{globalFontSize}</span>
          <button
            className="font-size-btn"
            title="Larger note text"
            onClick={() => setEditorFontSize(globalFontSize + 1)}
            disabled={globalFontSize >= 24}
          >
            <Plus size={11} />
            <span>A</span>
          </button>
        </div>
      </div>

      {linkOpen && (
        <div className="link-popover">
          <div className="link-popover-title">Link</div>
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
              <X size={12} />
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
          className="tiptap-wrap"
          style={{ "--note-size": `${globalFontSize}px` } as React.CSSProperties}
        >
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
              onClick: () => void api.reveal(useCairn.getState().vault ?? "", activePath),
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
