import { useDeferredValue, useMemo } from "react";
import { useCairn } from "../lib/store";
import { countWords, fmtNumber, readingTime } from "../lib/format";

export function StatusBar() {
  const activePath = useCairn((s) => s.activePath);
  const tab = useCairn((s) => s.tabs.find((t) => t.path === s.activePath));
  const vaultName = useCairn((s) => s.vaultName);
  const canvasOpen = useCairn((s) => s.canvasOpen);
  const focusMode = useCairn((s) => s.focusMode);
  const content = useDeferredValue(tab?.content ?? "");
  const words = useMemo(() => countWords(content), [content]);

  return (
    <div className="statusbar">
      <span className="status-item">
        <span className="status-dot" />
        {vaultName}
      </span>
      <span className="status-item">Text</span>
      {activePath && (
        <span className="status-item" title={activePath}>
          {activePath.split("/").slice(0, -1).join(" / ") || "root"}
        </span>
      )}
      <span className="status-spacer" />
      <span className="status-item">
        {canvasOpen && !focusMode ? "canvas · autosaves" : "saved to disk"}
      </span>
      <span className="status-item">{fmtNumber(words)} words</span>
      <span className="status-item">{fmtNumber(content.length)} chars</span>
      <span className="status-item">{readingTime(words)} read</span>
    </div>
  );
}
