import { FilePlus2, FolderOpen } from "lucide-react";
import { useNoteStore } from "../lib/store";
import { shortPath } from "../lib/format";
import { Logo } from "./Logo";

export function EmptyState({ mode }: { mode: "no-tabs" | "no-vault" }) {
  const createNote = useNoteStore((s) => s.createNote);
  const changeVault = useNoteStore((s) => s.changeVault);
  const openVault = useNoteStore((s) => s.openVault);
  const openDefaultVault = useNoteStore((s) => s.openDefaultVault);
  const notice = useNoteStore((s) => s.vaultNotice);
  const recent = useNoteStore((s) => s.recentVaults);
  const noVault = mode === "no-vault";
  return (
    <div className="empty">
      <div className="empty-inner">
        <Logo className="empty-mark" />
        <div className="empty-title">
          {noVault ? "Open a folder of notes" : "A quiet place for what you learn"}
        </div>
        {noVault && notice && (
          <div className="empty-notice" role="alert">
            {notice}
          </div>
        )}
        <div className="empty-sub">
          {noVault
            ? "Any folder works. Its Markdown files stay where they are."
            : "Write on the left. Sketch on the right. Both save themselves."}
        </div>
        <div className="empty-actions">
          {!noVault && (
            <button className="btn primary" onClick={() => void createNote("")}>
              <FilePlus2 size={12} /> New note
            </button>
          )}
          <button className={`btn${noVault ? " primary" : ""}`} onClick={() => void changeVault()}>
            <FolderOpen size={12} /> Open folder
          </button>
          {noVault && (
            <button className="btn" onClick={() => void openDefaultVault()}>
              Open starter notes
            </button>
          )}
        </div>
        {noVault && recent.length > 0 && (
          <div className="empty-recent">
            <div className="empty-recent-title">Recent folders</div>
            {recent.map((path) => (
              <button key={path} onClick={() => void openVault(path)}>
                {shortPath(path)}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
