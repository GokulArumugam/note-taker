import { useDeferredValue, useMemo } from "react";
import { useNoteStore } from "../lib/store";
import { countWords, fmtNumber, readingTime } from "../lib/format";

export function StatusBar() {
  const activePath = useNoteStore((s) => s.activePath);
  const tab = useNoteStore((s) => s.tabs.find((t) => t.path === s.activePath));
  const vaultName = useNoteStore((s) => s.vaultName);
  const canvasOpen = useNoteStore((s) => s.canvasOpen);
  const focusMode = useNoteStore((s) => s.focusMode);
  const entitlements = useNoteStore((s) => s.entitlements);
  const setSettingsOpen = useNoteStore((s) => s.setSettingsOpen);
  const content = useDeferredValue(tab?.content ?? "");
  const words = useMemo(() => countWords(content), [content]);

  return (
    <div className="statusbar">
      <span className="status-item">
        <span className="status-dot" />
        {vaultName}
      </span>
      {activePath && (
        <span className="status-item status-path" title={activePath}>
          {activePath.split("/").slice(0, -1).join(" / ") || "root"}
        </span>
      )}
      <span className="status-spacer" />
      <span className="status-item">
        {canvasOpen && !focusMode ? "Board synced" : "Local vault"}
      </span>
      <span className="status-item">{fmtNumber(words)} words</span>
      <span className="status-item">{readingTime(words)} read</span>
      {entitlements && (
        <button
          className={`status-tier${entitlements.tier === "pro" ? " pro" : ""}`}
          onClick={() => setSettingsOpen(true)}
          title="Plan & Preferences  ⌘,"
        >
          {entitlements.tier === "pro" ? "Pro" : "Local"}
        </button>
      )}
    </div>
  );
}
