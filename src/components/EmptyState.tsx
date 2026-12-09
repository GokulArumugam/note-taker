import { FilePlus2, FolderOpen } from "lucide-react";
import { useCairn } from "../lib/store";
import { Logo } from "./Logo";

export function EmptyState({ mode }: { mode: "no-tabs" | "no-vault" }) {
  const createNote = useCairn((s) => s.createNote);
  const changeVault = useCairn((s) => s.changeVault);
  const openDefaultVault = useCairn((s) => s.openDefaultVault);
  return (
    <div className="empty">
      <div className="empty-inner">
        <Logo className="empty-mark" />
        <div className="empty-title">
          {mode === "no-vault" ? "Point Note Taker at a folder" : "A quiet place for what you learn"}
        </div>
        <div className="empty-sub">
          {mode === "no-vault"
            ? "Any folder of Markdown files becomes a vault."
            : "Write on the left. Sketch on the right. Both save themselves."}
        </div>
        <div className="empty-actions">
          <button className="btn primary" onClick={() => void createNote("")}>
            <FilePlus2 size={12} /> New note
          </button>
          <button className="btn" onClick={() => void changeVault()}>
            <FolderOpen size={12} /> Open folder
          </button>
          <button className="btn" onClick={() => void openDefaultVault()}>
            Open starter vault
          </button>
        </div>
      </div>
    </div>
  );
}
